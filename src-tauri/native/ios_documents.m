#import <UIKit/UIKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

typedef void (*OchatDocumentReply)(void *, int32_t, const char *);

@interface OchatDocument : NSObject <UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate>
@property(nonatomic) void *context;
@property(nonatomic) OchatDocumentReply reply;
@property(nonatomic, strong) NSURL *target;
@property(nonatomic) uint64_t limit;
@property(nonatomic) BOOL exporting;
@end

// UIKit's delegate is weak. Only one picker may own the foreground scene.
// Terminal paths clear this reference before invoking Rust.
static OchatDocument *pending;
static __weak UIView *chatView;

void ochat_document_view(void *view) {
    chatView = (__bridge UIView *)view;
}

@implementation OchatDocument
- (void)finish:(int32_t)result name:(NSString *)name {
    if (pending != self) return;
    OchatDocumentReply reply = self.reply;
    void *context = self.context;
    pending = nil;
    reply(context, result, name.UTF8String);
}
- (void)presentationControllerDidDismiss:(UIPresentationController *)controller {
    [self finish:0 name:nil];
}
- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller {
    [self finish:0 name:nil];
}
- (void)documentPicker:(UIDocumentPickerViewController *)controller didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
    if (pending != self) return;
    if (self.exporting) {
        [self finish:urls.count == 1 ? 1 : 0 name:nil];
        return;
    }
    NSURL *url = urls.firstObject;
    if (urls.count != 1 || !url.isFileURL) {
        [self finish:-1 name:nil];
        return;
    }
    // asCopy:YES gives us an imported copy, never the provider's original.
    // Move that copy into the unique directory Rust owns. Recheck metadata
    // and validate the name on the Rust side before using any of the data.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSFileManager *fm = NSFileManager.defaultManager;
        NSDictionary *attrs = [fm attributesOfItemAtPath:url.path error:nil];
        int32_t result = -2;
        if ([attrs[NSFileType] isEqualToString:NSFileTypeRegular] &&
            [attrs[NSFileSize] unsignedLongLongValue] <= self.limit) {
            result = [fm moveItemAtURL:url toURL:self.target error:nil] ? 1 : -1;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            [self finish:result name:url.lastPathComponent];
        });
    });
}
@end

static void presentDocument(OchatDocument *owner, int32_t kind, NSString *value) {
    if (pending != owner) return;
    UIViewController *root = chatView.window.rootViewController;
    if (!root || UIApplication.sharedApplication.applicationState != UIApplicationStateActive) {
        [owner finish:-1 name:nil];
        return;
    }
    // The send confirmation can arrive during dismissal of Files.
    UIViewController *previous = root.presentedViewController;
    if (previous.isBeingDismissed && previous.transitionCoordinator) {
        BOOL queued = [previous.transitionCoordinator animateAlongsideTransition:nil
            completion:^(id<UIViewControllerTransitionCoordinatorContext> context) {
                dispatch_async(dispatch_get_main_queue(), ^{ presentDocument(owner, kind, value); });
            }];
        if (queued) return;
    }
    if (previous) {
        [owner finish:-1 name:nil];
        return;
    }
    if (kind >= 3) {
        BOOL french = kind == 4;
        UIAlertController *sheet = [UIAlertController alertControllerWithTitle:french ? @"Envoyer le fichier" : @"Send file"
                            message:value preferredStyle:UIAlertControllerStyleAlert];
        [sheet addAction:[UIAlertAction actionWithTitle:french ? @"Annuler" : @"Cancel" style:UIAlertActionStyleCancel
                            handler:^(UIAlertAction *action) { [owner finish:0 name:nil]; }]];
        [sheet addAction:[UIAlertAction actionWithTitle:french ? @"Envoyer" : @"Send" style:UIAlertActionStyleDefault
                            handler:^(UIAlertAction *action) { [owner finish:1 name:nil]; }]];
        [root presentViewController:sheet animated:YES completion:nil];
        return;
    }
    owner.target = [NSURL fileURLWithPath:value];
    owner.exporting = kind == 2;
    UIDocumentPickerViewController *picker = owner.exporting ?
        [[UIDocumentPickerViewController alloc] initForExportingURLs:@[owner.target] asCopy:YES] :
        [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:@[kind == 1 ? UTTypeImage : UTTypeData] asCopy:YES];
    picker.delegate = owner;
    picker.allowsMultipleSelection = NO;
    picker.presentationController.delegate = owner;
    [root presentViewController:picker animated:YES completion:nil];
}

void ochat_document(int32_t operation, const char *input, uint64_t limit,
                    void *context, OchatDocumentReply reply) {
    if (pending) {
        reply(context, -1, NULL);
        return;
    }
    pending = [OchatDocument new];
    pending.reply = reply;
    pending.context = context;
    pending.limit = limit;
    presentDocument(pending, operation, [NSString stringWithUTF8String:input]);
}
