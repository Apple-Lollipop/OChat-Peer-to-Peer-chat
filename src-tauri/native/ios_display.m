#import "ios_visual.h"
#import <UIKit/UIKit.h>

// Only the "Entire screen" choice uses this pipeline. It is independent of
// the app-only ReplayKit recorder and never falls back to another source.
// The display picker requires a real device. The simulator still covers
// call lifecycle, account state, app capture and notification preferences.
#if !TARGET_OS_SIMULATOR && __IPHONE_OS_VERSION_MAX_ALLOWED >= 270000 && __has_include(<ScreenCaptureKit/ScreenCaptureKit.h>)
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <VideoToolbox/VideoToolbox.h>
#import <ImageIO/ImageIO.h>
#include <math.h>

extern void ochat_video_frame(uint64_t ticket, const uint8_t *bytes, size_t length);

// Use a bounded bitmap and ImageIO. A background app must not submit GPU
// work, even when it has permission to continue sharing the display.
static BOOL encodeDisplay(uint64_t ticket, CVPixelBufferRef buffer, uint32_t height, double quality) {
    CGImageRef source = NULL;
    if (VTCreateCGImageFromCVPixelBuffer(buffer, NULL, &source) != noErr || !source) return NO;
    size_t w = CGImageGetWidth(source), h = CGImageGetHeight(source);
    if (!w || !h) { CGImageRelease(source); return NO; }
    double scale = MIN(1., MIN((double)height / h, (double)(height * 16 / 9) / w));
    w = MAX(1, (size_t)floor(w * scale));
    h = MAX(1, (size_t)floor(h * scale));
    CGColorSpaceRef colors = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    if (!colors) { CGImageRelease(source); return NO; }
    CGContextRef context = CGBitmapContextCreate(NULL, w, h, 8, 0, colors,
        kCGImageAlphaNoneSkipFirst | kCGBitmapByteOrder32Little);
    CGColorSpaceRelease(colors);
    if (!context) { CGImageRelease(source); return NO; }
    CGContextDrawImage(context, CGRectMake(0, 0, w, h), source);
    CGImageRelease(source);
    CGImageRef pixels = CGBitmapContextCreateImage(context);
    CGContextRelease(context);
    if (!pixels) return NO;
    BOOL sent = NO;
    NSUInteger limit = (height <= 540 ? 96 : 512) * 1024;
    for (int attempt = 0; attempt < 4; attempt++, quality *= .55) {
        NSMutableData *data = [NSMutableData data];
        CGImageDestinationRef out = CGImageDestinationCreateWithData(
            (__bridge CFMutableDataRef)data, CFSTR("public.jpeg"), 1, NULL);
        if (!out) break;
        NSDictionary *options = @{(__bridge NSString *)kCGImageDestinationLossyCompressionQuality:@(quality)};
        CGImageDestinationAddImage(out, pixels, (__bridge CFDictionaryRef)options);
        BOOL success = CGImageDestinationFinalize(out);
        CFRelease(out);
        if (!success || !data.length) break;
        if (data.length <= limit) {
            ochat_video_frame(ticket, data.bytes, data.length);
            sent = YES;
            break;
        }
    }
    CGImageRelease(pixels);
    return sent;
}

API_AVAILABLE(ios(27.0))
@interface OchatDisplay : NSObject <SCContentSharingPickerObserver, SCStreamOutput, SCStreamDelegate>
@property(nonatomic) uint64_t ticket;
@property(nonatomic) uint32_t height;
@property(nonatomic) double quality;
@property(nonatomic) NSTimeInterval period;
@property(nonatomic) NSTimeInterval lastFrame;
@property(nonatomic) BOOL previewSent;
@property(nonatomic, strong) SCStream *stream;
@property(nonatomic, strong) dispatch_queue_t frames;
@property(nonatomic) BOOL starting;
@property(atomic) BOOL stopped;
@property(atomic) BOOL approved;
@end

// All picker and lifetime changes are serialized by the UIKit queue. Only
// the serial sample handler updates lastFrame or encodes pixels.
static OchatDisplay *display API_AVAILABLE(ios(27.0));

@implementation OchatDisplay
- (void)stop:(int)reason {
    if (self.stopped || display != self) return;
    self.stopped = YES;
    [NSNotificationCenter.defaultCenter removeObserver:self];
    SCContentSharingPicker *picker = SCContentSharingPicker.sharedPicker;
    [picker removeObserver:self];
    picker.active = NO;
    SCStream *stream = self.stream;
    self.stream = nil;
    display = nil;
    if (reason) ochat_video_end(self.ticket, reason);
    if (stream) {
        [stream removeStreamOutput:self type:SCStreamOutputTypeScreen error:NULL];
        if (!self.starting) [stream stopCaptureWithCompletionHandler:^(NSError *error) {}];
    }
}
- (void)background:(NSNotification *)note {
    // Sharing must be confirmed while Ochat is still visible.
    if (!self.approved) [self stop:3];
}
- (void)locked:(NSNotification *)note { [self stop:3]; }
- (void)failed:(NSError *)error {
    if (error.code == SCStreamErrorMissingEntitlements) [self stop:4];
    else if (error.code == SCStreamErrorUserDeclined) [self stop:1];
    else [self stop:2];
}
- (void)present {
    SCContentSharingPicker *picker = SCContentSharingPicker.sharedPicker;
    if (!picker.available || UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
        [self stop:2];
        return;
    }
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:self selector:@selector(background:) name:UIApplicationDidEnterBackgroundNotification object:nil];
    [center addObserver:self selector:@selector(locked:) name:UIApplicationProtectedDataWillBecomeUnavailable object:nil];
    SCContentSharingPickerConfiguration *config = [SCContentSharingPickerConfiguration new];
    config.showsMicrophoneControl = NO;
    config.showsCameraControl = NO;
    picker.defaultConfiguration = config;
    [picker addObserver:self];
    picker.active = YES;
    [picker present];
}
- (void)contentSharingPickerStartDidFailWithError:(NSError *)error {
    dispatch_async(dispatch_get_main_queue(), ^{ [self failed:error]; });
}
- (void)contentSharingPicker:(SCContentSharingPicker *)picker didCancelForStream:(SCStream *)stream {
    dispatch_async(dispatch_get_main_queue(), ^{ [self stop:1]; });
}
- (void)contentSharingPicker:(SCContentSharingPicker *)picker didUpdateWithFilter:(SCContentFilter *)filter
                   forStream:(SCStream *)stream {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (self.stopped) return;
        // Never change a live source without another private confirmation.
        if (self.stream || stream || !filter) { [self stop:3]; return; }
        SCStreamConfiguration *config = [SCStreamConfiguration new];
        config.capturesAudio = NO;
        CGSize size = filter.contentRect.size;
        if (size.width > 0 && size.height > 0) {
            double scale = MIN((double)self.height / size.height,
                               (double)(self.height * 16 / 9) / size.width);
            config.width = MAX(2, (size_t)floor(size.width * scale / 2) * 2);
            config.height = MAX(2, (size_t)floor(size.height * scale / 2) * 2);
        }
        SCStream *capture = [[SCStream alloc] initWithFilter:filter configuration:config delegate:self];
        self.frames = dispatch_queue_create("app.ochat.display", DISPATCH_QUEUE_SERIAL);
        NSError *outputError = nil;
        if (![capture addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:self.frames error:&outputError]) {
            [self failed:outputError];
            return;
        }
        self.stream = capture;
        self.starting = YES;
        [capture startCaptureWithCompletionHandler:^(NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                self.starting = NO;
                if (self.stopped) {
                    if (!error) [capture stopCaptureWithCompletionHandler:^(NSError *stopError) {}];
                } else if (error) {
                    [self failed:error];
                }
            });
        }];
    });
}
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
    dispatch_async(dispatch_get_main_queue(), ^{ [self failed:error]; });
}
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    @autoreleasepool {
        if (self.stopped || (self.previewSent && !self.approved) ||
            type != SCStreamOutputTypeScreen || !sample ||
            !CMSampleBufferDataIsReady(sample) || !CMSampleBufferGetImageBuffer(sample)) return;
        NSArray *rows = (__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sample, false);
        NSDictionary *fields = rows.firstObject;
        NSNumber *status = fields[SCStreamFrameInfoStatus];
        if (status && status.integerValue != SCFrameStatusComplete) return;
        NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
        if (now - self.lastFrame < self.period * .96) return;
        self.lastFrame = now;
        if (encodeDisplay(self.ticket, CMSampleBufferGetImageBuffer(sample), self.height, self.quality)) {
            self.previewSent = YES;
        }
    }
}
@end

_Bool ochat_supports_display(void) {
    if (@available(iOS 27.0, *)) return SCContentSharingPicker.class != Nil;
    return 0;
}

void ochat_start_display(uint64_t ticket, uint32_t height, uint32_t fps, double quality) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (@available(iOS 27.0, *)) {
            if (display) { ochat_video_end(ticket, 2); return; }
            display = [OchatDisplay new];
            display.ticket = ticket;
            display.height = height;
            display.period = 1.0 / MAX(1, MIN(10, fps));
            display.quality = quality;
            [display present];
        } else ochat_video_end(ticket, 2);
    });
}

void ochat_approve_display(uint64_t ticket) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (@available(iOS 27.0, *)) {
            if (display.ticket != ticket) return;
            if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
                [display stop:3];
                return;
            }
            display.approved = YES;
        }
    });
}

void ochat_stop_display(uint64_t ticket) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (@available(iOS 27.0, *)) {
            if (display.ticket == ticket) [display stop:0];
        }
    });
}

#else
// Building with Xcode 26 remains supported for the app-only recorder.
_Bool ochat_supports_display(void) { return 0; }
void ochat_start_display(uint64_t ticket, uint32_t height, uint32_t fps, double quality) {
    ochat_video_end(ticket, 2);
}
void ochat_approve_display(uint64_t ticket) {}
void ochat_stop_display(uint64_t ticket) {}
#endif
