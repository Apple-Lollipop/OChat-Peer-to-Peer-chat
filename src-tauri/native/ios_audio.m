#import <AVFAudio/AVFAudio.h>
#import <UIKit/UIKit.h>

// The duplex worker owns activation for calls. A voice note uses only the
// WebView output. PlayAndRecord is required to select the receiver, even
// though this path never starts a capture stream or requests mic permission.
static BOOL noteRoute;

static void releaseNoteRoute(void) {
    if (!noteRoute) return;
    noteRoute = NO;
    AVAudioSession *session = AVAudioSession.sharedInstance;
    if ([session.category isEqualToString:AVAudioSessionCategoryPlayAndRecord] &&
        [session.mode isEqualToString:AVAudioSessionModeDefault]) {
        [session overrideOutputAudioPort:AVAudioSessionPortOverrideNone error:nil];
        [session setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
        [session setCategory:AVAudioSessionCategoryAmbient error:nil];
    }
}

static int32_t currentOutput(AVAudioSession *session) {
    NSString *port = session.currentRoute.outputs.firstObject.portType;
    if (!port) return -1;
    if ([port isEqualToString:AVAudioSessionPortBuiltInSpeaker]) return 1;
    if ([port isEqualToString:AVAudioSessionPortBuiltInReceiver]) return 2;
    return 3;
}

// A reloaded WebView only needs to observe the route owned by the call.
int32_t ochat_current_audio_output(void) {
    return currentOutput(AVAudioSession.sharedInstance);
}

// Main queue. speaker < 0 releases a note. Call teardown belongs exclusively
// to the worker, so a delayed hangup cannot deactivate a newer audio session.
int32_t ochat_set_audio_route(int32_t call, int32_t speaker, int32_t automatic) {
    if (speaker < 0) {
        if (!call) releaseNoteRoute();
        return 0;
    }
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) return -1;
    AVAudioSession *session = AVAudioSession.sharedInstance;
    if (call) {
        if (![session.category isEqualToString:AVAudioSessionCategoryPlayAndRecord]) return -1;
    } else if (!noteRoute) {
        if (![session setCategory:AVAudioSessionCategoryPlayAndRecord mode:AVAudioSessionModeDefault
                          options:AVAudioSessionCategoryOptionAllowBluetoothA2DP error:nil]) return -1;
        noteRoute = YES;
        if (![session setActive:YES error:nil]) {
            releaseNoteRoute();
            return -1;
        }
    }
    // Let the system keep an attached headset. A temporary override is
    // cleared by iOS if the user subsequently connects a new accessory.
    int32_t output = currentOutput(session);
    if (automatic && output != 2) return output;
    // Rejoining a channel can request the private route already in use.
    // An unnecessary port override still notifies both RemoteIO streams.
    if ((speaker && output == 1) || (!speaker && (output == 2 || output == 3))) return output;
    AVAudioSessionPortOverride target = speaker ? AVAudioSessionPortOverrideSpeaker
                                               : AVAudioSessionPortOverrideNone;
    if (![session overrideOutputAudioPort:target error:nil]) {
        if (!call) releaseNoteRoute();
        return -1;
    }
    output = currentOutput(session);
    if (!speaker && output == 1) return -1;
    return output;
}

// Called on the main queue by the explicit capture commands only.
// The Rust one-shot sender must be consumed exactly once, including on denial.
void ochat_request_microphone(void *context, void (*reply)(void *, int32_t)) {
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
        reply(context, -1);
        return;
    }
    releaseNoteRoute();
    [AVAudioApplication requestRecordPermissionWithCompletionHandler:^(BOOL granted) {
        reply(context, granted ? 1 : 0);
    }];
}

// Register once per process. NotificationCenter retains the observer blocks.
// A real interruption ends duplex audio. Locking the display or changing
// apps keeps a call alive. A permission popup only resigns active status.
void ochat_observe_call_interruptions(void (*stop)(void), void (*changed)(int32_t, int32_t),
                                      void (*background)(int32_t)) {
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserverForName:AVAudioSessionRouteChangeNotification
                        object:AVAudioSession.sharedInstance
                         queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification *notification) {
        NSNumber *reason = notification.userInfo[AVAudioSessionRouteChangeReasonKey];
        if (reason.unsignedIntegerValue == AVAudioSessionRouteChangeReasonNewDeviceAvailable ||
            reason.unsignedIntegerValue == AVAudioSessionRouteChangeReasonOldDeviceUnavailable) {
            changed(currentOutput(AVAudioSession.sharedInstance),
                    reason.unsignedIntegerValue == AVAudioSessionRouteChangeReasonOldDeviceUnavailable);
        }
    }];
    [center addObserverForName:UIApplicationDidEnterBackgroundNotification
                        object:nil
                         queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification *notification) {
        background(1);
        releaseNoteRoute();
    }];
    [center addObserverForName:UIApplicationWillEnterForegroundNotification
                        object:nil
                         queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification *notification) {
        background(0);
    }];
    [center addObserverForName:AVAudioSessionInterruptionNotification
                        object:AVAudioSession.sharedInstance
                         queue:nil
                    usingBlock:^(NSNotification *notification) {
        NSNumber *kind = notification.userInfo[AVAudioSessionInterruptionTypeKey];
        if (kind.unsignedIntegerValue == AVAudioSessionInterruptionTypeBegan) {
            dispatch_async(dispatch_get_main_queue(), ^{ releaseNoteRoute(); });
            stop();
        }
    }];
}
