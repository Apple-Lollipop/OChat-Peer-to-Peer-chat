#import <UIKit/UIKit.h>
#import <UserNotifications/UserNotifications.h>

// No APNs token, network request, or remote payload. The unlocked native
// account is the only producer. Serialize session changes and posts on main.
static NSUUID *session;
static NSString *callID;
static NSString *postedCallID;
static void (^incoming)(void);
static NSString *const testID = @"ochat.test";

static void removeAlert(NSString *identifier) {
    if (!identifier) return;
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    [center removePendingNotificationRequestsWithIdentifiers:@[identifier]];
    [center removeDeliveredNotificationsWithIdentifiers:@[identifier]];
}

static void clearAll(void) {
    callID = nil;
    postedCallID = nil;
    incoming = nil;
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    [center removeAllPendingNotificationRequests];
    [center removeAllDeliveredNotifications];
}

static void deliver(NSString *identifier, NSString *title, NSString *body, BOOL sound) {
    if (!session || UIApplication.sharedApplication.applicationState != UIApplicationStateBackground) return;
    NSUUID *owner = session;
    BOOL isCall = [callID isEqual:identifier];
    if (isCall) postedCallID = identifier;
    UNMutableNotificationContent *content = [UNMutableNotificationContent new];
    content.title = title;
    content.body = body;
    if (sound) content.sound = UNNotificationSound.defaultSound;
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
            if (incoming && callID) incoming();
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
    // Copy only the borrowed bytes on the P2P thread. The main queue
    // creates notification content only when iOS is actually in background.
    NSString *heading = [[NSString alloc] initWithBytes:title length:titleLen encoding:NSUTF8StringEncoding];
    NSString *detail = [[NSString alloc] initWithBytes:body length:bodyLen encoding:NSUTF8StringEncoding];
    dispatch_async(dispatch_get_main_queue(), ^{
        if (![owner isEqual:session]) return;
        if (call) {
            if ([callID isEqual:key]) return;
            removeAlert(postedCallID);
            postedCallID = nil;
            callID = key;
            incoming = nil;
            if (key) {
                incoming = ^{ deliver(key, heading, detail, sound); };
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
                    if ([owner isEqual:session] && [callID isEqual:key]) {
                        removeAlert(postedCallID);
                        postedCallID = nil;
                        callID = nil;
                        incoming = nil;
                    }
                });
            }
        }
        if (key) deliver(key, heading, detail, sound);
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
