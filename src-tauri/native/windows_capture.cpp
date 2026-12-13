// Windows Graphics Capture uses the selected HWND/HMONITOR. No screen scraping
// fallback: protected content remains subject to the OS capture policy.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <dwmapi.h>
#include <d3d11.h>
#include <d2d1_1.h>
#pragma comment(lib, "d2d1.lib")
#include <wincodec.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <algorithm>
#include <chrono>
#include <cstring>
#include <memory>
#include <string>
#include <thread>
#include <atomic>

using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace winrt::Windows::Graphics::DirectX::Direct3D11;
using SourceFn = void (*)(void *, uint64_t, uint32_t, bool, const char *, uint32_t, uint32_t);
using FrameFn = void (*)(void *, const uint8_t *, size_t);

namespace {
thread_local HRESULT openError = S_OK;
struct Listing { void *context; SourceFn source; unsigned display = 0; };
BOOL CALLBACK monitor(HMONITOR m, HDC, LPRECT box, LPARAM param) noexcept {
    auto list = reinterpret_cast<Listing *>(param);
    list->source(list->context, reinterpret_cast<uint64_t>(m), ++list->display, true, "",
        box->right - box->left, box->bottom - box->top);
    return TRUE;
}
bool eligible(HWND window, DWORD owner) {
    DWORD pid = 0, cloaked = 0, affinity = 0;
    GetWindowThreadProcessId(window, &pid);
    if (!pid || pid != owner || pid == GetCurrentProcessId() || !IsWindowVisible(window) ||
        IsIconic(window) || window == GetShellWindow() || (GetWindowLongPtrW(window, GWL_EXSTYLE) & WS_EX_TOOLWINDOW))
        return false;
    if (SUCCEEDED(DwmGetWindowAttribute(window, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked) return false;
    return !GetWindowDisplayAffinity(window, &affinity) || affinity == WDA_NONE;
}
BOOL CALLBACK window(HWND handle, LPARAM param) noexcept {
    try {
        DWORD pid = 0;
        GetWindowThreadProcessId(handle, &pid);
        RECT rect{};
        if (!eligible(handle,pid) || !GetWindowRect(handle, &rect) ||
            rect.right <= rect.left || rect.bottom <= rect.top) return TRUE;
        wchar_t title[257]{};
        if (!GetWindowTextW(handle,title,257)) return TRUE;
        auto list = reinterpret_cast<Listing *>(param);
        auto name = to_string(title);
        list->source(list->context, reinterpret_cast<uint64_t>(handle), pid, false, name.c_str(),
            rect.right-rect.left,rect.bottom-rect.top);
    } catch (...) { /* Ignore a window that vanished while enumerating. */ }
    return TRUE;
}

// A synchronous WIC source over the mapped staging texture. WIC asks only
// for the scanlines it needs instead of cloning an entire BGRA bitmap first.
struct MappedImage : implements<MappedImage,IWICBitmapSource,non_agile> {
    UINT width,height,pitch;
    const BYTE *data;
    MappedImage(UINT w,UINT h,D3D11_MAPPED_SUBRESOURCE const& pixels) :
        width(w),height(h),pitch(pixels.RowPitch),data(static_cast<const BYTE*>(pixels.pData)) {}
    HRESULT STDMETHODCALLTYPE GetSize(UINT *w,UINT *h) noexcept final {
        if(!w||!h)return E_POINTER;
        *w=width;*h=height;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetPixelFormat(WICPixelFormatGUID *format) noexcept final {
        if(!format)return E_POINTER;
        *format=GUID_WICPixelFormat32bppBGR;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetResolution(double *x,double *y) noexcept final {
        if(!x||!y)return E_POINTER;
        *x=*y=96.;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE CopyPalette(IWICPalette*) noexcept final {
        return WINCODEC_ERR_PALETTEUNAVAILABLE;
    }
    HRESULT STDMETHODCALLTYPE CopyPixels(const WICRect *box,UINT stride,UINT capacity,BYTE *output) noexcept final {
        if(!output)return E_POINTER;
        const auto area=box?*box:WICRect{0,0,int(width),int(height)};
        if(area.X<0||area.Y<0||area.Width<=0||area.Height<=0||
           uint64_t(area.X)+area.Width>width||uint64_t(area.Y)+area.Height>height)
            return E_INVALIDARG;
        const auto length=UINT(area.Width)*4;
        if(stride<length||uint64_t(area.Height-1)*stride+length>capacity)
            return WINCODEC_ERR_INSUFFICIENTBUFFER;
        const auto *pixels=data+size_t(area.Y)*pitch+size_t(area.X)*4;
        if(length==pitch&&length==stride)std::memcpy(output,pixels,size_t(length)*area.Height);
        else for(int row=0;row<area.Height;++row)
            std::memcpy(output+size_t(row)*stride,pixels+size_t(row)*pitch,length);
        return S_OK;
    }
};

struct Engine {
    com_ptr<ID3D11Device> device;
    com_ptr<ID3D11DeviceContext> context;
    com_ptr<ID3D11Texture2D> staging;
    com_ptr<ID3D11Texture2D> scaled;
    com_ptr<ID3D11Texture2D> shaderInput;
    com_ptr<ID2D1DeviceContext> resize;
    bool cpuScale = false;
    std::unique_ptr<BYTE[]> jpeg;
    com_ptr<IWICImagingFactory> factory;
    IDirect3DDevice direct{nullptr};
    GraphicsCaptureItem item{nullptr};
    Direct3D11CaptureFramePool pool{nullptr};
    GraphicsCaptureSession session{nullptr};
    winrt::Windows::Graphics::SizeInt32 size{};
    std::shared_ptr<std::atomic_bool> ended = std::make_shared<std::atomic_bool>(false);
    UINT maxHeight;
    HWND handle = nullptr;
    DWORD owner = 0;

    Engine(UINT height,D3D_DRIVER_TYPE driver) : maxHeight(height) {
        auto createDevice = [&](D3D_DRIVER_TYPE mode) {
            return D3D11CreateDevice(nullptr,mode,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                nullptr,0,D3D11_SDK_VERSION,device.put(),nullptr,context.put());
        };
        auto result = createDevice(driver);
        // Software rendering supports adapters without hardware D3D11. It
        // does not change the WGC capture target or any permission checks.
        if (result == DXGI_ERROR_UNSUPPORTED && driver == D3D_DRIVER_TYPE_HARDWARE)
            result = createDevice(D3D_DRIVER_TYPE_WARP);
        check_hresult(result);
        check_hresult(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(factory.put())));
    }

    Engine(uint64_t id, uint32_t pid, bool display, UINT height) : Engine(height,D3D_DRIVER_TYPE_HARDWARE) {
        auto interop = get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
        if (display) {
            auto target = reinterpret_cast<HMONITOR>(id);
            MONITORINFO info{}; info.cbSize = sizeof(info);
            check_bool(GetMonitorInfoW(target,&info));
            check_hresult(interop->CreateForMonitor(target,guid_of<GraphicsCaptureItem>(),put_abi(item)));
        } else {
            handle = reinterpret_cast<HWND>(id); owner = pid;
            if (!eligible(handle,owner)) throw hresult_access_denied();
            check_hresult(interop->CreateForWindow(handle,guid_of<GraphicsCaptureItem>(),put_abi(item)));
        }
        size = item.Size();
        if (size.Width <= 0 || size.Height <= 0) throw hresult_invalid_argument();
        check_hresult(CreateDirect3D11DeviceFromDXGIDevice(device.as<IDXGIDevice>().get(),
            reinterpret_cast<IInspectable **>(put_abi(direct))));
        pool = Direct3D11CaptureFramePool::CreateFreeThreaded(direct,DirectXPixelFormat::B8G8R8A8UIntNormalized,2,size);
        session = pool.CreateCaptureSession(item);
        item.Closed([flag=ended](auto const&,auto const&){ flag->store(true); });
        session.StartCapture();
    }
    ~Engine() noexcept {
        try { if (session)session.Close(); } catch (...) {}
        try { if (pool)pool.Close(); } catch (...) {}
    }

    void clearSurfaces() {
        resize=nullptr;shaderInput=nullptr;scaled=nullptr;staging=nullptr;
    }

    void setHeight(UINT height) {
        if(height==maxHeight)return;
        if((maxHeight<=180)!=(height<=180))jpeg.reset();
        maxHeight=height;
        clearSurfaces();
    }

    // Scale on the capture adapter before crossing into CPU memory. Keep the
    // WIC path for older drivers and surfaces lacking shader resource access.
    bool downsample(com_ptr<ID3D11Texture2D> const& texture,D3D11_TEXTURE2D_DESC input,UINT width,UINT height) {
        if (cpuScale || maxHeight<=180)return false;
        try {
            if (!scaled) {
                D3D11_TEXTURE2D_DESC desc{};
                desc.Width=width;desc.Height=height;
                desc.MipLevels=desc.ArraySize=desc.SampleDesc.Count=1;
                desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
                desc.BindFlags=D3D11_BIND_RENDER_TARGET|D3D11_BIND_SHADER_RESOURCE;
                check_hresult(device->CreateTexture2D(&desc,nullptr,scaled.put()));
                check_hresult(D2D1CreateDeviceContext(scaled.as<IDXGISurface>().get(),nullptr,resize.put()));
                resize->SetDpi(96,96);
            }
            const auto properties=D2D1::BitmapProperties1(D2D1_BITMAP_OPTIONS_NONE,
                D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM,D2D1_ALPHA_MODE_IGNORE),96,96);
            // Some WGC adapters deliver a surface that can only be copied.
            // Keep this fallback copy GPU-local and reuse the allocation.
            if(!(input.BindFlags&D3D11_BIND_SHADER_RESOURCE)){
                if(!shaderInput){
                    input.BindFlags=D3D11_BIND_SHADER_RESOURCE;
                    input.Usage=D3D11_USAGE_DEFAULT;
                    input.CPUAccessFlags=input.MiscFlags=0;
                    check_hresult(device->CreateTexture2D(&input,nullptr,shaderInput.put()));
                }
                context->CopyResource(shaderInput.get(),texture.get());
            }
            com_ptr<ID2D1Bitmap1> source;
            const auto &bitmap=shaderInput?shaderInput:texture;
            check_hresult(resize->CreateBitmapFromDxgiSurface(bitmap.as<IDXGISurface>().get(),&properties,source.put()));
            const auto target=D2D1::RectF(0,0,float(width),float(height));
            resize->BeginDraw();
            resize->DrawBitmap(source.get(),&target,1,D2D1_INTERPOLATION_MODE_LINEAR,nullptr,nullptr);
            check_hresult(resize->EndDraw());
            return true;
        }catch(hresult_error const&){
            clearSurfaces();cpuScale=true;
            return false;
        }
    }

    void encode(com_ptr<ID3D11Texture2D> const& texture, FrameFn write, void *target) {
        D3D11_TEXTURE2D_DESC desc{};
        texture->GetDesc(&desc);
        const double scale = std::min({1.,double(maxHeight)/desc.Height,(maxHeight*16./9.)/desc.Width});
        const UINT w=std::max(1u,UINT(desc.Width*scale)), h=std::max(1u,UINT(desc.Height*scale));
        const bool resized=scale<1. && downsample(texture,desc,w,h);
        auto *input=resized?scaled.get():texture.get();
        if(resized)input->GetDesc(&desc);
        if (!staging) {
            desc.Usage = D3D11_USAGE_STAGING; desc.BindFlags = desc.MiscFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
            check_hresult(device->CreateTexture2D(&desc,nullptr,staging.put()));
        }
        context->CopyResource(staging.get(),input);
        D3D11_MAPPED_SUBRESOURCE mapped{};
        check_hresult(context->Map(staging.get(),0,D3D11_MAP_READ,0,&mapped));
        struct Unmap {
            Engine *engine;
            ~Unmap(){engine->context->Unmap(engine->staging.get(),0);}
        } unmap{this};
        auto source=make_self<MappedImage>(desc.Width,desc.Height,mapped).as<IWICBitmapSource>();
        if (!resized && scale<1.) {
            com_ptr<IWICBitmapScaler> scaler;
            check_hresult(factory->CreateBitmapScaler(scaler.put()));
            check_hresult(scaler->Initialize(source.get(),w,h,WICBitmapInterpolationModeLinear));
            source=scaler.as<IWICBitmapSource>();
        }
        com_ptr<IWICFormatConverter> convert;
        check_hresult(factory->CreateFormatConverter(convert.put()));
        check_hresult(convert->Initialize(source.get(),GUID_WICPixelFormat24bppBGR,WICBitmapDitherTypeNone,
            nullptr,0,WICBitmapPaletteTypeCustom));
        // A single, bounded allocation for the session. Scrolling through a
        // gallery uses a small scratch buffer instead of an 8 MiB frame.
        const DWORD capacity=maxHeight<=180?256*1024:8*1024*1024;
        if(!jpeg)jpeg.reset(new BYTE[capacity]);
        com_ptr<IWICStream> stream;
        check_hresult(factory->CreateStream(stream.put()));
        check_hresult(stream->InitializeFromMemory(jpeg.get(),capacity));
        com_ptr<IWICBitmapEncoder> encoder;
        check_hresult(factory->CreateEncoder(GUID_ContainerFormatJpeg,nullptr,encoder.put()));
        check_hresult(encoder->Initialize(stream.get(),WICBitmapEncoderNoCache));
        com_ptr<IWICBitmapFrameEncode> frame;
        com_ptr<IPropertyBag2> options;
        check_hresult(encoder->CreateNewFrame(frame.put(),options.put()));
        PROPBAG2 prop{}; prop.pstrName=const_cast<LPOLESTR>(L"ImageQuality");
        VARIANT quality{}; quality.vt=VT_R4; quality.fltVal=maxHeight<=180?0.68f:0.94f;
        check_hresult(options->Write(1,&prop,&quality));
        check_hresult(frame->Initialize(options.get()));
        check_hresult(frame->SetSize(w,h));
        auto format=GUID_WICPixelFormat24bppBGR;
        check_hresult(frame->SetPixelFormat(&format));
        check_hresult(frame->WriteSource(convert.get(),nullptr));
        check_hresult(frame->Commit());check_hresult(encoder->Commit());
        ULARGE_INTEGER position{};
        check_hresult(stream->Seek({},STREAM_SEEK_CUR,&position));
        if(!position.QuadPart || position.QuadPart>capacity)throw hresult_invalid_argument();
        write(target,jpeg.get(),static_cast<size_t>(position.QuadPart));
    }
    int read(FrameFn write, void *target) {
        if(ended->load() || (handle && !eligible(handle,owner)))return -1;
        auto frame=pool.TryGetNextFrame();
        if (!frame) return 0;
        // The pool contains at most two frames. Prefer the latest, without
        // running a loop that could starve the encoder during motion.
        if(auto newer=pool.TryGetNextFrame()){
            frame.Close();
            frame=std::move(newer);
        }
        const auto next=frame.ContentSize();
        if (next.Width<=0 || next.Height<=0) return -1;
        if (next.Width!=size.Width || next.Height!=size.Height) {
            frame.Close();
            clearSurfaces();size=next;
            pool.Recreate(direct,DirectXPixelFormat::B8G8R8A8UIntNormalized,2,size);
            return 0;
        }
        com_ptr<ID3D11Texture2D> texture;
        auto access=frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
        check_hresult(access->GetInterface(IID_PPV_ARGS(texture.put())));
        encode(texture,write,target);
        return 1;
    }
};
}

extern "C" bool ochat_sources(void *context, SourceFn source) noexcept {
    Listing list{context,source};
    return EnumDisplayMonitors(nullptr,nullptr,monitor,reinterpret_cast<LPARAM>(&list))
        && EnumWindows(window,reinterpret_cast<LPARAM>(&list));
}
extern "C" void *ochat_open(uint64_t id,uint32_t owner,bool display,uint32_t height,uint32_t) noexcept {
    openError = S_OK;
    try {
        init_apartment(apartment_type::multi_threaded);
        try { return new Engine(id,owner,display,height); }
        catch (...) { uninit_apartment(); throw; }
    } catch (hresult_error const &error) { openError = error.code(); }
      catch (...) { openError = E_FAIL; }
    return nullptr;
}
extern "C" uint32_t ochat_open_error() noexcept { return static_cast<uint32_t>(openError); }
extern "C" int ochat_read(void *engine,void *context,FrameFn output,UINT height) noexcept {
    try {
        auto capture=static_cast<Engine *>(engine);
        capture->setHeight(height);
        return capture->read(output,context);
    }
    catch (...) { return -1; }
}
extern "C" void ochat_close(void *engine) noexcept {
    delete static_cast<Engine *>(engine);
    uninit_apartment();
}

// Linked only from the Rust unit tests. No window handle or capture item is
// constructed: WARP produces an isolated texture entirely in memory.
extern "C" bool ochat_test_texture(void *context, FrameFn output,bool changeSize) noexcept {
    try {
        init_apartment(apartment_type::multi_threaded);
        struct Shutdown { ~Shutdown(){uninit_apartment();} } shutdown;
        Engine engine(144,D3D_DRIVER_TYPE_WARP);
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width=changeSize?1920:640;desc.Height=changeSize?1080:360;
        desc.MipLevels=desc.ArraySize=desc.SampleDesc.Count=1;
        desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
        auto pixels=std::make_unique<uint32_t[]>(desc.Width*desc.Height);
        for(UINT row=0;row<desc.Height;++row)for(UINT col=0;col<desc.Width;++col){
            pixels[row*desc.Width+col]=((row/32+col/32)%2)?0xff35bed5u:0xff312851u;
        }
        D3D11_SUBRESOURCE_DATA data{pixels.get(),desc.Width*4,0};
        com_ptr<ID3D11Texture2D> texture;
        check_hresult(engine.device->CreateTexture2D(&desc,&data,texture.put()));
        if(changeSize) {
            for(const auto height:{540u,1080u,720u}){
                engine.setHeight(height);
                engine.encode(texture,output,context);
            }
        }else engine.encode(texture,output,context);
        return true;
    }catch(...){return false;}
}

// Manual test only. The same 32-bit pattern and D3D11 software adapter are
// used on every run. No display, capture session, HWND or monitor is opened.
extern "C" bool ochat_bench_texture(void *context,FrameFn output,UINT width,UINT height,
                                    UINT maxHeight,double *samples,UINT count) noexcept {
    try {
        init_apartment(apartment_type::multi_threaded);
        struct Shutdown { ~Shutdown(){uninit_apartment();} } shutdown;
        Engine engine(maxHeight,D3D_DRIVER_TYPE_WARP);
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width=width;desc.Height=height;desc.MipLevels=desc.ArraySize=desc.SampleDesc.Count=1;
        desc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.BindFlags=D3D11_BIND_SHADER_RESOURCE;
        auto pixels=std::make_unique<uint32_t[]>(width*height);
        // Gradient panels, repeated small details and sharp text-like strokes.
        for(UINT row=0;row<height;++row)for(UINT col=0;col<width;++col){
            const auto ink=row%26>=8 && row%26<19 && col%156<120 && ((row^col)%8)<3;
            const auto bg=0xff203040u+((row/5%128)<<16)+((col/6%144)<<8)+(col/9%96);
            pixels[row*width+col]=ink?0xffe6edf9u:bg;
        }
        D3D11_SUBRESOURCE_DATA data{pixels.get(),width*4,0};
        com_ptr<ID3D11Texture2D> texture;
        check_hresult(engine.device->CreateTexture2D(&desc,&data,texture.put()));
        for(UINT i=0;i<6;++i)engine.encode(texture,output,context);
        using Clock=std::chrono::steady_clock;
        for(UINT i=0;i<count;++i){
            const auto start=Clock::now();
            engine.encode(texture,output,context);
            samples[i]=std::chrono::duration<double,std::milli>(Clock::now()-start).count();
        }
        return true;
    }catch(...){return false;}
}
