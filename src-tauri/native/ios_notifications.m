#import <UIKit/UIKit.h>
#import <UserNotifications/UserNotifications.h>

// No APNs token, network request, or remote payload. The unlocked native
// account is the only producer. Serialize session changes and posts on main.
static NSUUID *session;
static NSString *callID;
static UNMutableNotificationContent *incoming;
static NSString *const testID = @"ochat.test";

static void removeAlert(NSString *identifier) {
    if (!identifier) return;
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    [center removePendingNotificationRequestsWithIdentifiers:@[identifier]];
    [center removeDeliveredNotificationsWithIdentifiers:@[identifier]];
}

static void clearAll(void) {
    callID = nil;
    incoming = nil;
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    [center removeAllPendingNotificationRequests];
    [center removeAllDeliveredNotifications];
}

static void deliver(NSString *identifier, UNNotificationContent *content) {
    if (!session || UIApplication.sharedApplication.applicationState != UIApplicationStateBackground) return;
    NSUUID *owner = session;
    BOOL isCall = [callID isEqual:identifier];
    UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:nil];
    [UNUserNotificationCenter.currentNotificationCenter addNotificationRequest:request
        withCompletionHandler:^(NSError *error) {
            if (error) return;
            dispatch_async(dispatch_get_main_queue(), ^{
                if (![owner isEqual:session] || (isCall && ![callID isEqual:identifier])) {
                    removeAlert(identifier);
                }
            });
        }];
}

@interface OchatNotificationDelegate : NSObject <UNUserNotificationCenterDelegate>
@end
@implementation OchatNotificationDelegate
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completion {
    // Ochat already has a foreground call sheet and a message sound.
    if ([notification.request.identifier isEqual:testID]) {
        completion(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionSound);
    } else {
        completion(0);
    }
}
@end

static void installObservers(void) {
    static OchatNotificationDelegate *delegate;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        delegate = [OchatNotificationDelegate new];
        UNUserNotificationCenter.currentNotificationCenter.delegate = delegate;
        NSNotificationCenter *events = NSNotificationCenter.defaultCenter;
        [events addObserverForName:UIApplicationDidEnterBackgroundNotification object:nil
             queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
            if (incoming && callID) deliver(callID, incoming);
        }];
        [events addObserverForName:UIApplicationDidBecomeActiveNotification object:nil
             queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
            // Unread state stays in the account. The application refreshes
            // messages and friend requests when its view becomes visible.
            [UNUserNotificationCenter.currentNotificationCenter removeAllDeliveredNotifications];
        }];
    });
}

void ochat_alerts_begin(const uint8_t *token, _Bool enabled) {
    NSUUID *owner = [[NSUUID alloc] initWithUUIDBytes:token];
    dispatch_async(dispatch_get_main_queue(), ^{
        installObservers();
        clearAll();
        session = owner;
        if (enabled) {
            [UNUserNotificationCenter.currentNotificationCenter
                requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
                completionHandler:^(BOOL granted, NSError *error) {}];
        }
    });
}

void ochat_alerts_clear(_Bool end) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (end) session = nil;
        clearAll();
    });
}

// A UUID and UTF-8 bytes are borrowed for this call only. Never include chat
// text in an identifier, a category, userInfo or a diagnostic.
void ochat_alert(const uint8_t *token, const uint8_t *identifier, _Bool call,
                 const uint8_t *title, size_t titleLen, const uint8_t *body, size_t bodyLen,
                 _Bool sound) {
    NSUUID *owner = [[NSUUID alloc] initWithUUIDBytes:token];
    NSString *key = identifier ? [[NSUUID alloc] initWithUUIDBytes:identifier].UUIDString : nil;
    UNMutableNotificationContent *content = [UNMutableNotificationContent new];
    if (key) {
        content.title = [[NSString alloc] initWithBytes:title length:titleLen encoding:NSUTF8StringEncoding];
        content.body = [[NSString alloc] initWithBytes:body length:bodyLen encoding:NSUTF8StringEncoding];
        if (sound) content.sound = UNNotificationSound.defaultSound;
    }
    dispatch_async(dispatch_get_main_queue(), ^{
        if (![owner isEqual:session]) return;
        if (call) {
            if ([callID isEqual:key]) return;
            removeAlert(callID);
            callID = key;
            incoming = key ? content : nil;
            if (key) {
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
                    if ([owner isEqual:session] && [callID isEqual:key]) {
                        removeAlert(key);
                        callID = nil;
                        incoming = nil;
                    }
                });
            }
        }
        if (key) deliver(key, content);
    });
}

typedef void (*OchatTestDone)(void *, int);
void ochat_alert_test(const uint8_t *token, _Bool french, void *ctx, OchatTestDone done) {
    NSUUID *owner = [[NSUUID alloc] initWithUUIDBytes:token];
    dispatch_async(dispatch_get_main_queue(), ^{
        if (![owner isEqual:session]) { done(ctx, -1); return; }
        UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
        [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
           completionHandler:^(BOOL granted, NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (error || ![owner isEqual:session]) { done(ctx, -1); return; }
                if (!granted) { done(ctx, 0); return; }
                UNMutableNotificationContent *content = [UNMutableNotificationContent new];
                content.title = @"Ochat";
                content.body = french ? @"Ceci est une notification de test." : @"This is a test notification.";
                content.sound = UNNotificationSound.defaultSound;
                [center addNotificationRequest:[UNNotificationRequest requestWithIdentifier:testID content:content trigger:nil]
                    withCompletionHandler:^(NSError *e) { done(ctx, e ? -1 : 1); }];
            });
        }];
    });
}
