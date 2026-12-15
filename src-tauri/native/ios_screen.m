#import "ios_visual.h"
#import <ReplayKit/ReplayKit.h>
#import <UIKit/UIKit.h>

// ReplayKit's in-app recorder never broadcasts other applications. Only
// foreground video enters Ochat. Do not mix in app sound or the microphone.
// Start, stop and delegate callbacks are serialized on the main queue.
@interface OchatScreen : NSObject <RPScreenRecorderDelegate>
@property(nonatomic) uint64_t ticket;
@property(nonatomic) BOOL starting;
@property(nonatomic) BOOL stopping;
@property(atomic) BOOL visible;
@property(nonatomic) NSTimeInterval lastFrame;
@end

static OchatScreen *activeScreen;

@implementation OchatScreen
- (void)releaseRecorder {
    if (activeScreen != self) return;
    self.visible = NO;
    [NSNotificationCenter.defaultCenter removeObserver:self];
    RPScreenRecorder *recorder = RPScreenRecorder.sharedRecorder;
    if (recorder.delegate == self) recorder.delegate = nil;
    activeScreen = nil;
}
- (void)stop:(int)reason {
    if (activeScreen != self || self.stopping) return;
    self.stopping = YES;
    self.visible = NO;
    if (reason) ochat_video_end(self.ticket, reason);
    if (!self.starting) [self stopRecorder];
}
- (void)stopRecorder {
    if (activeScreen != self) return;
    [RPScreenRecorder.sharedRecorder stopCaptureWithHandler:^(NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{ [self releaseRecorder]; });
    }];
}
- (void)screenRecorder:(RPScreenRecorder *)recorder didStopRecordingWithError:(NSError *)error
    previewViewController:(RPPreviewViewController *)preview {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (activeScreen != self) return;
        self.visible = NO;
        if (!self.stopping) ochat_video_end(self.ticket, 3);
        [self releaseRecorder];
    });
}
- (void)pause:(NSNotification *)note { self.visible = NO; }
- (void)resume:(NSNotification *)note {
    if (!self.starting && !self.stopping) self.visible = YES;
}
- (void)background:(NSNotification *)note { [self stop:3]; }

- (void)start:(uint32_t)height fps:(uint32_t)fps quality:(double)quality {
    RPScreenRecorder *recorder = RPScreenRecorder.sharedRecorder;
    if (!recorder.available || recorder.recording ||
        UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
        ochat_video_end(self.ticket, 2);
        [self releaseRecorder];
        return;
    }
    self.starting = YES;
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:self selector:@selector(pause:) name:UIApplicationWillResignActiveNotification object:nil];
    [center addObserver:self selector:@selector(resume:) name:UIApplicationDidBecomeActiveNotification object:nil];
    [center addObserver:self selector:@selector(background:) name:UIApplicationDidEnterBackgroundNotification object:nil];
    recorder.delegate = self;
    recorder.microphoneEnabled = NO;
    recorder.cameraEnabled = NO;
    const NSTimeInterval period = 1.0 / MAX(1, MIN(30, fps));
    [recorder startCaptureWithHandler:^(CMSampleBufferRef sample, RPSampleBufferType type, NSError *error) {
        if (error) {
            dispatch_async(dispatch_get_main_queue(), ^{ [self stop:3]; });
            return;
        }
        if (!self.visible || type != RPSampleBufferTypeVideo || !sample ||
            !CMSampleBufferDataIsReady(sample) || !CMSampleBufferGetImageBuffer(sample)) return;
        // The handler is serial. Drop frames before any copying or encoding.
        const NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
        if (now - self.lastFrame < period * 0.96) return;
        self.lastFrame = now;
        NSNumber *orientation = (__bridge NSNumber *)CMGetAttachment(sample, (__bridge CFStringRef)RPVideoSampleOrientationKey, NULL);
        int value = orientation.intValue;
        if (self.visible) ochat_video_sample(self.ticket, sample, value >= 1 && value <= 8 ? value : 1, height, quality);
    } completionHandler:^(NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (activeScreen != self) return;
            self.starting = NO;
            if (error) {
                if (!self.stopping) ochat_video_end(self.ticket,
                    error.code == RPRecordingErrorUserDeclined ? 1 : 2);
                [self releaseRecorder];
            } else if (self.stopping) {
                // A late system grant cannot restart a cancelled share.
                [self stopRecorder];
            } else {
                self.visible = UIApplication.sharedApplication.applicationState == UIApplicationStateActive;
            }
        });
    }];
}
@end

void ochat_start_screen(uint64_t ticket, uint32_t height, uint32_t fps, double quality) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (activeScreen) { ochat_video_end(ticket, 2); return; }
        activeScreen = [OchatScreen new];
        activeScreen.ticket = ticket;
        [activeScreen start:height fps:fps quality:quality];
    });
}

void ochat_stop_screen(uint64_t ticket) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (activeScreen.ticket == ticket) [activeScreen stop:0];
    });
}
