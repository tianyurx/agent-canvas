// A separate AppKit sheet, with no app URL protocol, script message handler,
// Tauri initialization scripts, or access to the Canvas window's data store.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include <stdatomic.h>

// Used only by the packaged --portable-check against its disposable 32px fixture.
static atomic_bool renderedFixture;
bool canvas_rendered_fixture(void) { return atomic_load(&renderedFixture); }

extern bool canvas_reload_artifact(const char *, void *, void (*)(void *, const unsigned char *, size_t));

static void copyBytes(void *context, const unsigned char *bytes, size_t length) {
    [(__bridge NSMutableData *)context appendBytes:bytes length:length];
}

static NSInteger port(NSURL *url) {
    return url.port ? url.port.integerValue : ([url.scheme.lowercaseString isEqual:@"https"] ? 443 : 80);
}

static BOOL sameOrigin(NSURL *start, NSURL *next) {
    if (!start || !next || next.user || next.password || !next.host.length) return NO;
    return [start.scheme.lowercaseString isEqual:next.scheme.lowercaseString] &&
           [start.host.lowercaseString isEqual:next.host.lowercaseString] && port(start) == port(next);
}

API_AVAILABLE(macos(11.0))
@interface CanvasBrowser : NSViewController <WKNavigationDelegate, WKUIDelegate>
@property(copy) NSString *address;
@property(copy) NSString *mime;
@property(strong) NSURL *origin;
@property(strong) WKWebView *web;
@property(strong) NSTextField *location;
@property(strong) NSTextField *status;
@property(strong) NSButton *previous;
@property(strong) NSButton *next;
@property(strong) NSButton *refresh;
@property(strong) NSButton *smaller;
@property(strong) NSButton *larger;
@property(strong) NSProgressIndicator *spinner;
@property BOOL closed;
@end

@implementation CanvasBrowser
- (NSButton *)button:(NSString *)symbol name:(NSString *)name action:(SEL)action {
    NSImage *image = [NSImage imageWithSystemSymbolName:symbol accessibilityDescription:name];
    NSButton *button = [NSButton buttonWithImage:image target:self action:action];
    button.bordered = NO;
    button.toolTip = name;
    button.accessibilityLabel = name;
    button.imageScaling = NSImageScaleProportionallyDown;
    [button.widthAnchor constraintEqualToConstant:26].active = YES;
    [button.heightAnchor constraintEqualToConstant:28].active = YES;
    return button;
}

- (void)loadView {
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
    config.defaultWebpagePreferences.allowsContentJavaScript = self.origin != nil;
    config.preferences.javaScriptCanOpenWindowsAutomatically = NO;
    config.allowsAirPlayForMediaPlayback = NO;
    config.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeAll;
    self.web = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:config];
    self.web.navigationDelegate = self;
    self.web.UIDelegate = self;
    self.web.allowsLinkPreview = NO;
    self.web.allowsBackForwardNavigationGestures = self.origin != nil;
    [self.web unregisterDraggedTypes];

    self.previous = [self button:@"chevron.left" name:@"Back" action:@selector(back:)];
    self.next = [self button:@"chevron.right" name:@"Forward" action:@selector(forward:)];
    self.refresh = [self button:@"arrow.clockwise" name:@"Reload" action:@selector(reload:)];
    self.smaller = [self button:@"minus.magnifyingglass" name:@"Zoom out" action:@selector(zoomOut:)];
    self.larger = [self button:@"plus.magnifyingglass" name:@"Zoom in" action:@selector(zoomIn:)];
    self.refresh.keyEquivalent = @"r";
    self.refresh.keyEquivalentModifierMask = NSEventModifierFlagCommand;
    NSButton *done = [NSButton buttonWithTitle:@"Done" target:self action:@selector(done:)];
    done.bezelStyle = NSBezelStyleRounded;
    done.keyEquivalent = @"\e";
    self.location = [NSTextField labelWithString:self.address];
    self.location.font = [NSFont systemFontOfSize:13 weight:NSFontWeightMedium];
    self.location.lineBreakMode = self.origin ? NSLineBreakByTruncatingTail : NSLineBreakByTruncatingMiddle;
    self.location.alignment = NSTextAlignmentCenter;
    self.location.selectable = YES;
    self.location.maximumNumberOfLines = 1;
    self.location.toolTip = self.address;
    [self.location setContentCompressionResistancePriority:250 forOrientation:NSLayoutConstraintOrientationHorizontal];
    [self.location setContentHuggingPriority:100 forOrientation:NSLayoutConstraintOrientationHorizontal];
    NSStackView *bar = [NSStackView stackViewWithViews:@[self.previous,self.next,self.refresh,self.location,
                                                        self.smaller,self.larger,done]];
    bar.alignment = NSLayoutAttributeCenterY;
    bar.spacing = 6;
    bar.detachesHiddenViews = YES;
    self.previous.hidden = self.next.hidden = self.origin == nil;
    self.spinner = [NSProgressIndicator new];
    self.spinner.style = NSProgressIndicatorStyleSpinning;
    self.spinner.controlSize = NSControlSizeSmall;
    self.spinner.displayedWhenStopped = NO;
    self.status = [NSTextField labelWithString:@""];
    self.status.font = [NSFont systemFontOfSize:12];
    self.status.textColor = NSColor.secondaryLabelColor;
    self.status.lineBreakMode = NSLineBreakByTruncatingTail;
    [self.status setContentCompressionResistancePriority:250 forOrientation:NSLayoutConstraintOrientationHorizontal];

    NSView *root = [[NSView alloc] initWithFrame:NSMakeRect(0,0,880,540)];
    for (NSView *view in @[bar,self.web,self.spinner,self.status]) {
        view.translatesAutoresizingMaskIntoConstraints = NO;
        [root addSubview:view];
    }
    [NSLayoutConstraint activateConstraints:@[
        [bar.leadingAnchor constraintEqualToAnchor:root.leadingAnchor constant:14],
        [bar.trailingAnchor constraintEqualToAnchor:root.trailingAnchor constant:-14],
        [bar.topAnchor constraintEqualToAnchor:root.topAnchor],
        [bar.heightAnchor constraintEqualToConstant:48],
        [self.web.topAnchor constraintEqualToAnchor:bar.bottomAnchor],
        [self.web.leadingAnchor constraintEqualToAnchor:root.leadingAnchor],
        [self.web.trailingAnchor constraintEqualToAnchor:root.trailingAnchor],
        [self.web.bottomAnchor constraintEqualToAnchor:root.bottomAnchor constant:-30],
        [self.spinner.leadingAnchor constraintEqualToAnchor:root.leadingAnchor constant:12],
        [self.spinner.centerYAnchor constraintEqualToAnchor:self.status.centerYAnchor],
        [self.status.centerYAnchor constraintEqualToAnchor:root.bottomAnchor constant:-15],
        [self.status.leadingAnchor constraintEqualToAnchor:root.leadingAnchor constant:34],
        [self.status.trailingAnchor constraintEqualToAnchor:root.trailingAnchor constant:-14],
    ]];
    self.view = root;
    [self sync];
}

- (void)sync {
    self.previous.enabled = self.web.canGoBack;
    self.next.enabled = self.web.canGoForward;
    self.larger.enabled = self.zoom < 3;
    self.smaller.enabled = self.zoom > 0.5;
    if (sameOrigin(self.origin,self.web.URL)) {
        self.location.stringValue = self.web.URL.absoluteString;
        self.location.toolTip = self.location.stringValue;
    }
}

- (void)loading {
    self.refresh.enabled = NO;
    [self.spinner startAnimation:nil];
    self.status.textColor = NSColor.secondaryLabelColor;
    self.status.stringValue = @"Loading…";
}

- (void)finish:(NSString *)error {
    if (self.closed) return;
    [self.spinner stopAnimation:nil];
    self.refresh.enabled = YES;
    self.status.textColor = error ? NSColor.systemOrangeColor : NSColor.secondaryLabelColor;
    NSString *message = self.origin ? @"Private preview  ·  Same-origin navigation" :
        ([self.mime isEqual:@"text/html"] ? @"Local preview  ·  Scripts and linked resources are off" : @"Local image");
    self.status.stringValue = error ?: [NSString stringWithFormat:@"%@  ·  %.0f%%",message,100*self.zoom];
    [self sync];
}

- (void)showLocal:(NSData *)bytes {
    // Never grant file:// access. Enforce policy before parsing any supplied markup.
    NSString *body;
    if ([self.mime isEqual:@"text/html"]) {
        body = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
    } else {
        body = [NSString stringWithFormat:
           @"<style>body{margin:0;display:grid;min-height:100vh;place-items:center;background:#191b20}"
            "img{max-width:100%%;max-height:100vh;object-fit:contain}</style>"
            "<img alt='Artifact' src='data:%@;base64,%@'>",self.mime,[bytes base64EncodedStringWithOptions:0]];
    }
    if (!body) { [self finish:@"Cannot read this file. Check the original and reload."]; return; }
    NSString *policy = @"<!doctype html><meta charset='UTF-8'><meta http-equiv='Content-Security-Policy' "
        "content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; "
        "base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'\">"
        "<meta http-equiv='x-dns-prefetch-control' content='off'>";
    [self.web loadHTMLString:[policy stringByAppendingString:body] baseURL:nil];
}

- (void)reload:(id)sender {
    if (self.closed || !self.refresh.enabled) return;
    [self loading];
    if (self.origin) {
        if (sameOrigin(self.origin,self.web.URL) && [self.web reloadFromOrigin]) return;
        [self.web loadRequest:[NSURLRequest requestWithURL:self.origin]];
        return;
    }
    NSString *path = self.address;
    __weak CanvasBrowser *weakSelf = self;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0), ^{
        NSMutableData *data = [NSMutableData data];
        bool ok = canvas_reload_artifact(path.UTF8String,(__bridge void *)data,copyBytes);
        dispatch_async(dispatch_get_main_queue(), ^{
            CanvasBrowser *owner = weakSelf;
            if (!owner || owner.closed) return;
            if (ok) [owner showLocal:data];
            else [owner finish:@"Could not reload. Showing the previous version. Check the file and retry."];
        });
    });
}

- (void)back:(id)sender { if (self.web.canGoBack) [self.web goBack]; }
- (void)forward:(id)sender { if (self.web.canGoForward) [self.web goForward]; }
- (CGFloat)zoom {
    return [self.mime hasPrefix:@"image/"] ? self.web.magnification : self.web.pageZoom;
}
- (void)adjustZoom:(CGFloat)delta {
    CGFloat scale = MAX(.5, MIN(3,self.zoom + delta));
    // Page zoom alone reflows a large image back to its fitted width.
    if ([self.mime hasPrefix:@"image/"]) {
        CGRect frame = self.web.bounds;
        [self.web setMagnification:scale centeredAtPoint:CGPointMake(CGRectGetMidX(frame),CGRectGetMidY(frame))];
    } else self.web.pageZoom = scale;
    [self finish:nil];
}
- (void)zoomIn:(id)sender { [self adjustZoom:.25]; }
- (void)zoomOut:(id)sender { [self adjustZoom:-.25]; }

- (void)done:(id)sender {
    if (self.closed) return;
    self.closed = YES;
    NSWindow *sheet = self.view.window;
    [self.web stopLoading];
    self.web.navigationDelegate = nil;
    self.web.UIDelegate = nil;
    [sheet.sheetParent endSheet:sheet];
}
- (void)cancelOperation:(id)sender { [self done:sender]; }

// Links stay within the reviewed origin. Nothing is forwarded to a system app.
- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action
 decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    NSURL *url = action.request.URL;
    BOOL allowed = self.origin ? sameOrigin(self.origin,url) :
        (action.targetFrame.isMainFrame && [url.absoluteString isEqual:@"about:blank"]);
    BOOL download = NO;
    if (@available(macOS 11.3,*)) download = action.shouldPerformDownload;
    if (!allowed || download || !action.targetFrame || self.closed) {
        decide(WKNavigationActionPolicyCancel);
        if (action.targetFrame.isMainFrame || !action.targetFrame)
            [self finish:@"This link cannot open here. Use the external browser for other sites or downloads."];
        return;
    }
    decide(WKNavigationActionPolicyAllow);
}

- (void)webView:(WKWebView *)web decidePolicyForNavigationResponse:(WKNavigationResponse *)response
 decisionHandler:(void (^)(WKNavigationResponsePolicy))decide {
    BOOL allowed = !self.origin || sameOrigin(self.origin,response.response.URL);
    if ([response.response isKindOfClass:[NSHTTPURLResponse class]]) {
        NSString *value = [(NSHTTPURLResponse *)response.response valueForHTTPHeaderField:@"Content-Disposition"];
        if ([value.lowercaseString containsString:@"attachment"]) allowed = NO;
    }
    if (allowed && response.canShowMIMEType) decide(WKNavigationResponsePolicyAllow);
    else {
        decide(WKNavigationResponsePolicyCancel);
        if (response.isForMainFrame) [self finish:@"Unsupported page or download. Try opening the original externally."];
    }
}

- (void)webView:(WKWebView *)web didStartProvisionalNavigation:(WKNavigation *)nav { [self loading]; }
- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)nav {
    if (![self.mime hasPrefix:@"image/"]) { [self finish:nil]; return; }
    // Only our fixed local image wrapper is evaluated, never a website or supplied HTML.
    [web evaluateJavaScript:@"[document.images[0]?.naturalWidth,document.images[0]?.naturalHeight]"
          completionHandler:^(NSArray *size, NSError *error) {
        if (self.closed) return;
        if (error || size.count != 2 || ![size[0] integerValue] || ![size[1] integerValue]) {
            [self finish:@"Could not decode this image. Check the original file and reload."];
            return;
        }
        [self finish:nil];
        if ([NSProcessInfo.processInfo.arguments containsObject:@"--portable-check"] &&
            [self.address.lastPathComponent isEqual:@"Canvas sample.png"] &&
            [size[0] integerValue] == 32 && [size[1] integerValue] == 32) {
            [self done:nil];
            atomic_store(&renderedFixture,true);
        }
    }];
}
- (void)webView:(WKWebView *)web didFailNavigation:(WKNavigation *)nav withError:(NSError *)error {
    if (error.code != NSURLErrorCancelled)
        [self finish:@"Could not load this preview. Check the source and reload, or open it externally."];
}
- (void)webView:(WKWebView *)web didFailProvisionalNavigation:(WKNavigation *)nav withError:(NSError *)error {
    [self webView:web didFailNavigation:nav withError:error];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)web {
    [self finish:@"The preview stopped. Reload to try again."];
}
- (void)webView:(WKWebView *)web didReceiveAuthenticationChallenge:(NSURLAuthenticationChallenge *)challenge
 completionHandler:(void (^)(NSURLSessionAuthChallengeDisposition, NSURLCredential *))complete {
    BOOL tls = [challenge.protectionSpace.authenticationMethod isEqual:NSURLAuthenticationMethodServerTrust];
    complete(tls ? NSURLSessionAuthChallengePerformDefaultHandling : NSURLSessionAuthChallengeCancelAuthenticationChallenge, nil);
    if (!tls) [self finish:@"Authentication required. Open the original in your browser."];
}
- (void)webView:(WKWebView *)web runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
 initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))complete {
    complete(nil);
    [self finish:@"File selection is off in previews."];
}
- (void)webView:(WKWebView *)web requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)origin
 initiatedByFrame:(WKFrameInfo *)frame type:(WKMediaCaptureType)type
 decisionHandler:(void (^)(WKPermissionDecision))decide API_AVAILABLE(macos(12.0)) {
    decide(WKPermissionDecisionDeny);
}
@end

// All Rust inputs are borrowed for this call only. AppKit retains the sheet
// until endSheet, and the sheet owns the controller and its private web view.
bool canvas_show_artifact(void *parent, const char *address, const char *mime,
                          const unsigned char *bytes, size_t count) {
    if (@available(macOS 11.0,*)) {
        if (!NSThread.isMainThread || !parent || !address || !mime) return false;
        NSWindow *host = (__bridge NSWindow *)parent;
        if (host.attachedSheet) return false;
        CanvasBrowser *browser = [CanvasBrowser new];
        browser.address = [NSString stringWithUTF8String:address];
        browser.mime = [NSString stringWithUTF8String:mime];
        if (!browser.address.length || !browser.mime) return false;
        if (!browser.mime.length) {
            browser.origin = [NSURL URLWithString:browser.address];
            NSString *scheme = browser.origin.scheme.lowercaseString;
            if ((![scheme isEqual:@"http"] && ![scheme isEqual:@"https"]) ||
                !sameOrigin(browser.origin,browser.origin)) return false;
        } else if (!bytes && count) return false;

        NSSize size = host.contentView.bounds.size;
        if (size.width < 480 || size.height < 300) return false;
        size.width = MIN(size.width-36,1500);
        size.height = MIN(size.height-46,1050);
        NSWindow *sheet = [NSWindow windowWithContentViewController:browser];
        sheet.title = @"Artifact preview";
        sheet.styleMask = NSWindowStyleMaskTitled;
        sheet.releasedWhenClosed = NO;
        [sheet setContentSize:size];
        [host beginSheet:sheet completionHandler:nil];
        [browser loading];
        if (browser.origin) [browser.web loadRequest:[NSURLRequest requestWithURL:browser.origin]];
        else [browser showLocal:[NSData dataWithBytes:bytes length:count]];
        return true;
    }
    return false;
}
