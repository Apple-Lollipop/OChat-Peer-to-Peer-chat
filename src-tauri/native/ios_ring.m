#import <AVFAudio/AVFAudio.h>
#import <UIKit/UIKit.h>

// Main queue only. Ambient playback observes silent mode, does not take
// over other apps' audio and never activates the microphone.
static AVAudioPlayer *ring;
static NSUUID *owner;

static void stopRinging(void) {
    if (!owner) return;
    owner = nil;
    [ring stop];
    ring = nil;
    AVAudioSession *session = AVAudioSession.sharedInstance;
    if ([session.category isEqualToString:AVAudioSessionCategoryAmbient]) {
        [session setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
    }
}

void ochat_ring_stop(const uint8_t *identifier) {
    if ([owner isEqual:[[NSUUID alloc] initWithUUIDBytes:identifier]]) stopRinging();
}

void ochat_ring_start(const uint8_t *identifier, const uint8_t *pcm, size_t count, float volume) {
    stopRinging();
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) return;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationWillResignActiveNotification
            object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
                stopRinging();
            }];
    });

    // The existing Ochat ringtone is 16 kHz mono, signed little-endian PCM.
    // AVAudioPlayer reads a WAV container. Keep it entirely in memory.
    uint32_t length = (uint32_t)count, riffSize = length + 36;
    NSMutableData *wave = [NSMutableData dataWithCapacity:44 + length];
    [wave appendBytes:"RIFF" length:4];
    [wave appendBytes:&riffSize length:4];
    [wave appendBytes:"WAVEfmt " length:8];
    const uint32_t fmt[] = {16, 0x00010001, 16000, 32000, 0x00100002};
    [wave appendBytes:fmt length:sizeof(fmt)];
    [wave appendBytes:"data" length:4];
    [wave appendBytes:&length length:4];
    [wave appendBytes:pcm length:count];

    AVAudioSession *session = AVAudioSession.sharedInstance;
    if (![session setCategory:AVAudioSessionCategoryAmbient mode:AVAudioSessionModeDefault
                      options:0 error:nil]) return;
    owner = [[NSUUID alloc] initWithUUIDBytes:identifier];
    ring = [[AVAudioPlayer alloc] initWithData:wave error:nil];
    ring.volume = volume;
    ring.numberOfLoops = 9; // at most 30 seconds, matching the invite timeout
    if (![ring play]) stopRinging();
}
