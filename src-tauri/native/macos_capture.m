// ScreenCaptureKit bridge. Use the same filter for a private preview and
// publication. Only an opaque Rust-issued selection can request a source.
#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <CoreImage/CoreImage.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#import <ImageIO/ImageIO.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#include <math.h>
#include <stdbool.h>
#include <unistd.h>

typedef void (*OchatSource)(void *,uint64_t,uint32_t,bool,const char *,uint32_t,uint32_t);
typedef void (*OchatFrame)(void *,const uint8_t *,size_t);

// This check runs at startup. Never enumerate sources or ask for recording
// access until the user actually opens the picker.
bool ochat_gallery_available(void) {
    @autoreleasepool {
        if(@available(macOS 12.3,*)){
            return NSClassFromString(@"SCShareableContent")!=Nil &&
                   NSClassFromString(@"SCStream")!=Nil;
        }
        return false;
    }
}

static SCShareableContent *content(void) API_AVAILABLE(macos(12.3)) {
    __block SCShareableContent *result=nil;
    dispatch_semaphore_t done=dispatch_semaphore_create(0);
    [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:YES
        completionHandler:^(SCShareableContent *value,NSError *error) {
            if(!error)result=value;
            dispatch_semaphore_signal(done);
        }];
    if(dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW,15*NSEC_PER_SEC)))return nil;
    return result;
}

static BOOL eligible(SCWindow *window) API_AVAILABLE(macos(12.3)) {
    if(window.windowLayer!=0 || !window.onScreen || window.owningApplication==nil ||
       window.owningApplication.processID==getpid() || CGRectIsEmpty(window.frame))return NO;
    // Respect windows that explicitly disable sharing even when the OS lists them.
    NSArray *info=CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionIncludingWindow,window.windowID));
    NSDictionary *entry=info.firstObject;
    NSNumber *state=entry[(__bridge NSString *)kCGWindowSharingState];
    return state && state.unsignedIntValue!=kCGWindowSharingNone;
}

bool ochat_sources(void *ctx,OchatSource source) {
    @autoreleasepool {
        if(@available(macOS 12.3,*)){
            SCShareableContent *list=content();
            if(!list)return false;
            uint32_t index=0;
            for(SCDisplay *display in list.displays){
                source(ctx,display.displayID,++index,true,"",(uint32_t)display.width,(uint32_t)display.height);
            }
            for(SCWindow *window in list.windows){
                if(!eligible(window))continue;
                NSString *name=window.title.length?window.title:window.owningApplication.applicationName;
                source(ctx,window.windowID,(uint32_t)window.owningApplication.processID,false,
                       name.UTF8String,(uint32_t)window.frame.size.width,(uint32_t)window.frame.size.height);
            }
            return true;
        }
        return false;
    }
}

API_AVAILABLE(macos(12.3))
@interface OchatScreen : NSObject <SCStreamOutput,SCStreamDelegate> {
    CVPixelBufferRef _latest;
}
@property(nonatomic,strong) SCStream *stream;
@property(nonatomic,strong) CIContext *renderer;
@property(atomic) BOOL stopped;
@property(nonatomic) CGFloat quality;
@end

@implementation OchatScreen
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
    self.stopped=YES;
}
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    if(type!=SCStreamOutputTypeScreen || self.stopped || !CMSampleBufferIsValid(sample))return;
    NSArray *attachments=(__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sample,false);
    NSDictionary *fields=attachments.firstObject;
    NSNumber *status=fields[SCStreamFrameInfoStatus];
    if(status && status.integerValue!=SCFrameStatusComplete)return;
    CVPixelBufferRef image=CMSampleBufferGetImageBuffer(sample);
    if(!image)return;
    @synchronized(self){
        if(_latest)CVPixelBufferRelease(_latest);
        _latest=CVPixelBufferRetain(image);
    }
}
- (int)read:(void *)context send:(OchatFrame)send height:(uint32_t)height {
    if(self.stopped)return -1;
    CVPixelBufferRef image=NULL;
    @synchronized(self){
        image=_latest;
        _latest=NULL;
    }
    if(!image)return 0;
    CIImage *pixels=[CIImage imageWithCVPixelBuffer:image];
    CGFloat scale=MIN((CGFloat)height/pixels.extent.size.height,(CGFloat)height*16./(9.*pixels.extent.size.width));
    if(scale<1.)pixels=[pixels imageByApplyingTransform:CGAffineTransformMakeScale(scale,scale)];
    CGColorSpaceRef colors=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    NSDictionary *options=@{(__bridge NSString *)kCGImageDestinationLossyCompressionQuality:@(self.quality)};
    NSData *encoded=[self.renderer JPEGRepresentationOfImage:pixels colorSpace:colors options:options];
    CGColorSpaceRelease(colors);
    CVPixelBufferRelease(image);
    if(!encoded.length || self.stopped)return -1;
    send(context,encoded.bytes,encoded.length);
    return 1;
}
- (void)close {
    self.stopped=YES;
    [self.stream stopCaptureWithCompletionHandler:^(NSError *error){ (void)error; }];
    self.stream=nil;
}
- (void)dealloc {
    if(_latest)CVPixelBufferRelease(_latest);
}
@end

void *ochat_open(uint64_t identifier,uint32_t owner,bool display,uint32_t height,uint32_t fps){
    @autoreleasepool {
        if(@available(macOS 12.3,*)){
            SCShareableContent *list=content();
            if(!list)return NULL;
            SCContentFilter *filter=nil;
            CGSize size=CGSizeZero;
            if(display){
                for(SCDisplay *screen in list.displays){
                    if(screen.displayID!=identifier)continue;
                    // Exclude the Ochat process, including the share-toolbar panel
                    // created after the user approves the private preview.
                    NSMutableArray *own=[NSMutableArray array];
                    for(SCRunningApplication *app in list.applications){
                        if(app.processID==getpid())[own addObject:app];
                    }
                    if(!own.count)return NULL;
                    filter=[[SCContentFilter alloc] initWithDisplay:screen excludingApplications:own exceptingWindows:@[]];
                    size=CGSizeMake(screen.width,screen.height);
                    break;
                }
            }else{
                for(SCWindow *window in list.windows){
                    if(window.windowID!=identifier || (uint32_t)window.owningApplication.processID!=owner)continue;
                    if(!eligible(window))return NULL;
                    filter=[[SCContentFilter alloc] initWithDesktopIndependentWindow:window];
                    size=window.frame.size;
                    break;
                }
            }
            if(!filter || size.width<=0 || size.height<=0)return NULL;
            CGFloat scale=MIN((CGFloat)height/size.height,(CGFloat)height*16./(9.*size.width));
            SCStreamConfiguration *configuration=[SCStreamConfiguration new];
            configuration.width=MAX(2,(NSInteger)floor(size.width*scale));
            configuration.height=MAX(2,(NSInteger)floor(size.height*scale));
            configuration.minimumFrameInterval=CMTimeMake(1,(int32_t)fps);
            configuration.pixelFormat=kCVPixelFormatType_32BGRA;
            configuration.queueDepth=3;
            configuration.showsCursor=height>180;
            OchatScreen *capture=[OchatScreen new];
            capture.renderer=[CIContext contextWithOptions:@{kCIContextCacheIntermediates:@NO}];
            capture.quality=height<=180?.68:.94;
            capture.stream=[[SCStream alloc] initWithFilter:filter configuration:configuration delegate:capture];
            dispatch_queue_t queue=dispatch_queue_create("ochat.screen",DISPATCH_QUEUE_SERIAL);
            NSError *error=nil;
            if(![capture.stream addStreamOutput:capture type:SCStreamOutputTypeScreen sampleHandlerQueue:queue error:&error]){
                [capture close];return NULL;
            }
            dispatch_semaphore_t started=dispatch_semaphore_create(0);
            __block BOOL ok=NO;
            [capture.stream startCaptureWithCompletionHandler:^(NSError *failure){
                ok=failure==nil;dispatch_semaphore_signal(started);
            }];
            if(dispatch_semaphore_wait(started,dispatch_time(DISPATCH_TIME_NOW,8*NSEC_PER_SEC)) || !ok){
                [capture close];return NULL;
            }
            return (__bridge_retained void *)capture;
        }
        return NULL;
    }
}

int ochat_read(void *engine,void *context,OchatFrame send,uint32_t height){
    @autoreleasepool {
        if(@available(macOS 12.3,*)){
            return [(__bridge OchatScreen *)engine read:context send:send height:height];
        }
        return -1;
    }
}

void ochat_close(void *engine){
    @autoreleasepool {
        if(@available(macOS 12.3,*)){
            OchatScreen *capture=(__bridge_transfer OchatScreen *)engine;
            [capture close];
        }
    }
}
