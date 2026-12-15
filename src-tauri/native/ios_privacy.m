#import <UIKit/UIKit.h>

// Keep an opaque native view above WKWebView during the app switcher snapshot.
// React synchronously even when JavaScript execution is already suspended.
@interface OchatPrivacyCover : UIView
@end

@implementation OchatPrivacyCover
- (void)cover:(NSNotification *)notification {
    if ([notification.object isKindOfClass:UIScene.class] &&
        notification.object != self.window.windowScene) return;
    [self.superview bringSubviewToFront:self];
    self.hidden = NO;
}

- (void)uncover:(NSNotification *)notification {
    if ([notification.object isKindOfClass:UIScene.class] &&
        notification.object != self.window.windowScene) return;
    self.hidden = YES;
}
@end

void ochat_install_privacy_cover(void *webview) {
    UIView *view = (__bridge UIView *)webview;
    OchatPrivacyCover *cover = [[OchatPrivacyCover alloc] initWithFrame:view.bounds];
    cover.backgroundColor = UIColor.systemBackgroundColor;
    cover.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    cover.hidden = YES;
    [view addSubview:cover];
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:cover selector:@selector(cover:) name:UIApplicationWillResignActiveNotification object:nil];
    [center addObserver:cover selector:@selector(cover:) name:UISceneWillDeactivateNotification object:nil];
    [center addObserver:cover selector:@selector(uncover:) name:UIApplicationDidBecomeActiveNotification object:nil];
    [center addObserver:cover selector:@selector(uncover:) name:UISceneDidActivateNotification object:nil];
}

// The OS expires this item even if Ochat is suspended or killed after copying.
void ochat_copy_secret(const uint8_t *bytes, size_t len) {
    NSString *text = [[NSString alloc] initWithBytes:bytes length:len encoding:NSUTF8StringEncoding];
    [UIPasteboard.generalPasteboard setItems:@[@{@"public.utf8-plain-text": text}]
                                   options:@{
                                       UIPasteboardOptionLocalOnly: @YES,
                                       UIPasteboardOptionExpirationDate: [NSDate dateWithTimeIntervalSinceNow:60]
                                   }];
}
