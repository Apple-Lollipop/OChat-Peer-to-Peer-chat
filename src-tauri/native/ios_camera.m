#import "ios_visual.h"
#import <AVFoundation/AVFoundation.h>
#import <CoreImage/CoreImage.h>
#import <ImageIO/ImageIO.h>
#import <UIKit/UIKit.h>
#include <math.h>

extern void ochat_video_frame(uint64_t ticket, const uint8_t *bytes, size_t length);

// Camera and ReplayKit use the same bounded JPEG profile. No files are
// created, and no camera or screen sample ever enters browser storage.
void ochat_video_sample(uint64_t ticket, CMSampleBufferRef sample, int orientation,
                        uint32_t height, double quality) {
    @autoreleasepool {
        CVPixelBufferRef buffer = CMSampleBufferGetImageBuffer(sample);
        if (!buffer || height == 0) return;
        static CIContext *renderer;
        static dispatch_once_t once;
        dispatch_once(&once, ^{
            renderer = [CIContext contextWithOptions:@{kCIContextCacheIntermediates:@NO}];
        });
        CIImage *pixels = [CIImage imageWithCVPixelBuffer:buffer];
        if (orientation >= 2 && orientation <= 8) {
            pixels = [pixels imageByApplyingOrientation:orientation];
        }
        CGRect rect = pixels.extent;
        if (CGRectIsEmpty(rect)) return;
        CGFloat scale = MIN(1., MIN((CGFloat)height / rect.size.height,
                                    (CGFloat)(height * 16 / 9) / rect.size.width));
        if (scale < 1.) {
            pixels = [pixels imageByApplyingTransform:CGAffineTransformMakeScale(scale, scale)];
        }
        rect = pixels.extent;
        pixels = [pixels imageByCroppingToRect:CGRectMake(ceil(rect.origin.x), ceil(rect.origin.y),
                                                         floor(rect.size.width), floor(rect.size.height))];
        CGColorSpaceRef colors = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        if (!colors) return;
        NSUInteger limit = (height <= 540 ? 96 : 512) * 1024;
        for (int attempt = 0; attempt < 4; attempt++, quality *= .55) {
            NSDictionary *options = @{(__bridge NSString *)kCGImageDestinationLossyCompressionQuality:@(quality)};
            NSData *data = [renderer JPEGRepresentationOfImage:pixels colorSpace:colors options:options];
            if (!data.length) break;
            if (data.length <= limit) {
                ochat_video_frame(ticket, data.bytes, data.length);
                break;
            }
        }
        CGColorSpaceRelease(colors);
    }
}

@interface OchatCamera : NSObject <AVCaptureVideoDataOutputSampleBufferDelegate>
@property(nonatomic) uint64_t ticket;
@property(nonatomic) uint32_t height;
@property(nonatomic) uint32_t fps;
@property(nonatomic) double quality;
@property(nonatomic) BOOL rear;
@property(atomic) BOOL stopped;
@property(nonatomic) BOOL starting;
@property(nonatomic) NSTimeInterval lastFrame;
@property(nonatomic,strong) AVCaptureSession *session;
@property(nonatomic,strong) AVCaptureDeviceRotationCoordinator *rotation;
@end

// Ownership and lifecycle are confined to main. AVFoundation setup, blocking
// start/stop, and sample processing are serialized off the UI thread.
static OchatCamera *activeCamera;
static dispatch_queue_t cameraQueue;

@implementation OchatCamera
- (void)stop:(int)reason {
    if (activeCamera != self) return;
    self.stopped = YES;
    activeCamera = nil;
    [NSNotificationCenter.defaultCenter removeObserver:self];
    if (reason) ochat_video_end(self.ticket, reason);
    dispatch_async(cameraQueue, ^{
        [self.session stopRunning];
        self.session = nil;
        self.rotation = nil;
    });
}
- (void)interrupted:(NSNotification *)notification {
    dispatch_async(dispatch_get_main_queue(), ^{ [self stop:3]; });
}
- (void)background:(NSNotification *)notification {
    [self stop:3];
}
- (void)captureOutput:(AVCaptureOutput *)output didOutputSampleBuffer:(CMSampleBufferRef)sample
        fromConnection:(AVCaptureConnection *)connection {
    NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
    if (self.stopped || now - self.lastFrame < .98 / self.fps) return;
    self.lastFrame = now;
    static const int exif[] = {1, 6, 3, 8};
    int turn = (int)lround(self.rotation.videoRotationAngleForHorizonLevelCapture / 90.);
    ochat_video_sample(self.ticket, sample, exif[(turn + 4) % 4], self.height, self.quality);
}
- (BOOL)configure {
    AVCaptureDevicePosition position = self.rear ? AVCaptureDevicePositionBack : AVCaptureDevicePositionFront;
    AVCaptureDevice *device = [AVCaptureDevice defaultDeviceWithDeviceType:AVCaptureDeviceTypeBuiltInWideAngleCamera
                                                               mediaType:AVMediaTypeVideo position:position];
    if (!device || self.stopped) return NO;
    AVCaptureDeviceInput *input = [AVCaptureDeviceInput deviceInputWithDevice:device error:nil];
    if (!input) return NO;
    AVCaptureSession *session = [AVCaptureSession new];
    // Never disturb the duplex call's microphone, echo cancellation or route.
    session.automaticallyConfiguresApplicationAudioSession = NO;
    if (![session canAddInput:input]) return NO;
    [session addInput:input];
    AVCaptureSessionPreset preset = self.height > 720 ? AVCaptureSessionPreset1920x1080
                                                     : AVCaptureSessionPreset1280x720;
    if ([session canSetSessionPreset:preset]) session.sessionPreset = preset;
    AVCaptureVideoDataOutput *output = [AVCaptureVideoDataOutput new];
    output.alwaysDiscardsLateVideoFrames = YES;
    [output setSampleBufferDelegate:self queue:cameraQueue];
    if (![session canAddOutput:output]) return NO;
    [session addOutput:output];
    AVCaptureConnection *link = [output connectionWithMediaType:AVMediaTypeVideo];
    if ([link isVideoRotationAngleSupported:0]) link.videoRotationAngle = 0;
    self.rotation = [[AVCaptureDeviceRotationCoordinator alloc] initWithDevice:device previewLayer:nil];
    self.session = session;
    for (NSNotificationName name in @[AVCaptureSessionRuntimeErrorNotification,
                                      AVCaptureSessionWasInterruptedNotification]) {
        [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(interrupted:)
                                                   name:name object:session];
    }
    if (self.stopped) return NO;
    [session startRunning];
    return session.isRunning;
}
- (void)activate:(NSNotification *)notification {
    if (self.stopped || self.starting || UIApplication.sharedApplication.applicationState != UIApplicationStateActive ||
        [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo] != AVAuthorizationStatusAuthorized) return;
    self.starting = YES;
    dispatch_async(cameraQueue, ^{
        if (![self configure]) dispatch_async(dispatch_get_main_queue(), ^{ [self stop:2]; });
    });
}
@end

void ochat_start_camera(uint64_t ticket, uint32_t height, uint32_t fps, double quality, int rear) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
            ochat_video_end(ticket, 2);
            return;
        }
        if (!cameraQueue) cameraQueue = dispatch_queue_create("app.ochat.camera", DISPATCH_QUEUE_SERIAL);
        [activeCamera stop:3];
        OchatCamera *camera = [OchatCamera new];
        activeCamera = camera;
        camera.ticket = ticket;
        camera.height = height;
        camera.fps = fps;
        camera.quality = quality;
        camera.rear = rear != 0;
        NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
        [center addObserver:camera selector:@selector(background:) name:UIApplicationDidEnterBackgroundNotification object:nil];
        [center addObserver:camera selector:@selector(background:) name:UISceneDidEnterBackgroundNotification object:nil];
        // The permission prompt temporarily deactivates the app. Do not start
        // a session until both permission and foreground focus are present.
        [center addObserver:camera selector:@selector(activate:) name:UIApplicationDidBecomeActiveNotification object:nil];
        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL granted) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (!granted) [camera stop:1];
                else [camera activate:nil];
            });
        }];
    });
}

void ochat_stop_camera(uint64_t ticket) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (activeCamera.ticket == ticket) [activeCamera stop:0];
    });
}
