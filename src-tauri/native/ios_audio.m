#import <AVFAudio/AVFAudio.h>
#import <UIKit/UIKit.h>

// Called on the main queue by the explicit start/answer commands only.
// The Rust one-shot sender must be consumed exactly once, including on denial.
void ochat_request_microphone(void *context, void (*reply)(void *, int32_t)) {
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
        reply(context, -1);
        return;
    }
    [AVAudioApplication requestRecordPermissionWithCompletionHandler:^(BOOL granted) {
        reply(context, granted ? 1 : 0);
    }];
}

// Register once per process. NotificationCenter retains the observer blocks.
// Backgrounding ends a call. A permission dialog only resigns activity and
// must not cancel the user's own answer before they can grant access.
void ochat_observe_call_interruptions(void (*stop)(void)) {
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserverForName:UIApplicationDidEnterBackgroundNotification
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification *notification) {
        stop();
    }];
    [center addObserverForName:AVAudioSessionInterruptionNotification
                        object:AVAudioSession.sharedInstance
                         queue:nil
                    usingBlock:^(NSNotification *notification) {
        NSNumber *kind = notification.userInfo[AVAudioSessionInterruptionTypeKey];
        if (kind.unsignedIntegerValue == AVAudioSessionInterruptionTypeBegan) {
            stop();
        }
    }];
}
