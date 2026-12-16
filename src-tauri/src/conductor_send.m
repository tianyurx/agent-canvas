// Only an explicit send or model change enters this code. No keystrokes, clipboard,
// AppleScript or writes to Conductor's storage. Target the app's actual
// composer via public macOS Accessibility actions on a verified window.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Security/Security.h>

bool canvas_conductor_access(bool prompt) {
    if (!prompt) return AXIsProcessTrusted();
    return AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)@{
        (__bridge NSString *)kAXTrustedCheckOptionPrompt: @YES
    });
}

static id readAttr(id node, NSString *key, AXError *error) {
    if (!node) return nil;
    CFTypeRef out = NULL;
    AXError status = AXUIElementCopyAttributeValue((__bridge AXUIElementRef)node,
            (__bridge CFStringRef)key, &out);
    if (error) *error = status;
    if (status != kAXErrorSuccess) return nil;
    return CFBridgingRelease(out);
}

static id attr(id node, NSString *key) {
    return readAttr(node, key, NULL);
}

static NSString *label(id node) {
    for (NSString *key in @[@"AXTitle", @"AXDescription", @"AXHelp"]) {
        id name = attr(node, key);
        if ([name isKindOfClass:NSString.class] && [name length]) return name;
    }
    return @"";
}

static NSArray *children(id node) {
    id list = attr(node, @"AXChildren");
    return [list isKindOfClass:NSArray.class] ? list : @[];
}

static BOOL signedConductor(NSRunningApplication *app) {
    if (!app || app.terminated || ![app.bundleIdentifier isEqual:@"com.conductor.app"]) return NO;
    SecCodeRef code = NULL;
    SecRequirementRef requirement = NULL;
    NSDictionary *guest = @{(__bridge NSString *)kSecGuestAttributePid: @(app.processIdentifier)};
    OSStatus status = SecCodeCopyGuestWithAttributes(NULL, (__bridge CFDictionaryRef)guest,
                                                   kSecCSDefaultFlags, &code);
    if (status == errSecSuccess)
        status = SecRequirementCreateWithString(CFSTR("anchor apple generic and identifier \"com.conductor.app\" and certificate leaf[subject.OU] = \"27XN666UJ7\""),
                                                kSecCSDefaultFlags, &requirement);
    if (status == errSecSuccess) status = SecCodeCheckValidity(code, kSecCSDefaultFlags, requirement);
    if (requirement) CFRelease(requirement);
    if (code) CFRelease(code);
    return status == errSecSuccess;
}

// Match complete components. The observed desktop URL is separate from the
// conductor:// navigation request, which alone gives no evidence of focus.
static BOOL matches(NSURL *url, NSString *path, NSString *session) {
    if (![url isKindOfClass:NSURL.class]) return NO;
    NSURLComponents *u = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    if (![u.scheme isEqual:@"tauri"] || ![u.host isEqual:@"localhost"] || u.port || u.user ||
        u.password || u.fragment || ![u.percentEncodedPath isEqual:path]) return NO;
    NSUInteger sessions = 0, types = 0;
    for (NSURLQueryItem *item in u.queryItems) {
        if ([item.name isEqual:@"sessionId"]) {
            if (![item.value isEqual:session]) return NO;
            sessions++;
        } else if ([item.name isEqual:@"activeTabType"]) {
            if (![item.value isEqual:@"session"]) return NO;
            types++;
        }
    }
    return sessions == 1 && types == 1;
}

static BOOL writable(id field) {
    Boolean yes = false;
    return field && AXUIElementIsAttributeSettable((__bridge AXUIElementRef)field,
            kAXValueAttribute, &yes) == kAXErrorSuccess && yes;
}

static BOOL exact(NSString *value, NSString *text) {
    return [value isKindOfClass:NSString.class] &&
        ([value isEqualToString:text] || [value isEqualToString:[text stringByAppendingString:@"\n"]]);
}

static BOOL blank(id field) {
    id value = attr(field, @"AXValue");
    if (exact(value, @"")) return YES;
    // Chromium can expose the empty contenteditable hint as its value.
    // The empty state also requires a disabled Send button.
    return exact(value, @"What do you want to work on?") || exact(value, @"Add a follow up");
}

static BOOL isSend(NSString *name) {
    return [name isEqual:@"Send message"] || [name isEqual:@"Send message ↵"];
}

// Only descend through structural containers. Avoid walking transcript text,
// web previews or the terminal. Skip any nested document.
static id findGroup(id root, BOOL web, NSTimeInterval deadline) {
    NSMutableArray *queue = [NSMutableArray arrayWithObject:root];
    for (NSUInteger i=0; i<queue.count && i<480; i++) {
        if (NSProcessInfo.processInfo.systemUptime > deadline) return nil;
        id node = queue[i];
        NSString *role = attr(node, @"AXRole");
        if (web && [role isEqual:@"AXWebArea"]) return node;
        if (!web && [role isEqual:@"AXGroup"] &&
            [label(node) caseInsensitiveCompare:@"composer"] == NSOrderedSame) return node;
        if (i && ![role isEqual:@"AXGroup"] && ![role isEqual:@"AXScrollArea"] &&
            ![role isEqual:@"AXSplitGroup"] && ![role isEqual:@"AXLayoutArea"]) continue;
        for (id child in children(node).reverseObjectEnumerator) {
            if (queue.count >= 800) break;
            [queue addObject:child];
        }
    }
    return nil;
}

// A change means the user may have chosen another app or taken over the chat.
// Compare counts only during one send. Never observe key values or click targets.
static uint64_t interactionCount(void) {
    const CGEventType types[] = { kCGEventKeyDown, kCGEventLeftMouseDown,
        kCGEventRightMouseDown, kCGEventOtherMouseDown, kCGEventScrollWheel };
    uint64_t count = 0;
    for (size_t i = 0; i < sizeof(types) / sizeof(types[0]); i++)
        count += CGEventSourceCounterForEventType(kCGEventSourceStateCombinedSessionState, types[i]);
    return count;
}

// Compare complete model labels only. Keep version components and suffixes
// (e.g. 1m) distinct. Never infer an item from its position or a shortcut.
static NSString *modelLabel(NSString *name) {
    if (![name isKindOfClass:NSString.class] || name.length > 128) return @"";
    return [[name.lowercaseString stringByReplacingOccurrencesOfString:@" " withString:@"-"]
        stringByReplacingOccurrencesOfString:@"." withString:@"-"];
}

// Search only the known composer for the current picker, then a menu owned
// by that picker. Never walk the surrounding page or select a free-form button.
static id modelControl(id root, id window, NSString *model, BOOL menu) {
    NSMutableArray *queue = [NSMutableArray arrayWithObject:root];
    NSString *expected = modelLabel(model);
    id result = nil;
    NSTimeInterval end = NSProcessInfo.processInfo.systemUptime + 0.8;
    for (NSUInteger i=0; i<queue.count; i++) {
        if (queue.count > 120 || NSProcessInfo.processInfo.systemUptime > end) return nil;
        id node = queue[i];
        NSString *role = attr(node, @"AXRole");
        if (!role) return nil;
        if (!i || [role isEqual:@"AXGroup"] || [role isEqual:@"AXScrollArea"] ||
            (menu && [role isEqual:@"AXMenu"])) {
            [queue addObjectsFromArray:children(node)];
            continue;
        }
        BOOL candidate = menu ? ([role isEqual:@"AXMenuItem"] || [role isEqual:@"AXRadioButton"] ||
            [role isEqual:@"AXRow"] || [role isEqual:@"AXListBoxOption"]) :
            ([role isEqual:@"AXPopUpButton"] || ([role isEqual:@"AXButton"] &&
            ([attr(node, @"AXHasPopup") isEqual:@YES] || [attr(node, @"AXHasPopup") isEqual:@"menu"])));
        if (!candidate) continue;
        if (![modelLabel(label(node)) isEqual:expected] &&
            (menu || ![modelLabel(attr(node, @"AXValue")) isEqual:expected])) continue;
        if (result || ![attr(node, @"AXWindow") isEqual:window] ||
            ![attr(node, @"AXEnabled") isEqual:@YES]) return nil;
        result = node;
    }
    return result;
}

static id ownedMenu(id picker, id window) {
    NSMutableArray *nodes = [children(picker) mutableCopy];
    id links = attr(picker, @"AXLinkedUIElements");
    if ([links isKindOfClass:NSArray.class]) [nodes addObjectsFromArray:links];
    if (nodes.count > 32) return nil;
    id result = nil;
    for (id node in nodes) {
        id role = attr(node, @"AXRole");
        if (![role isEqual:@"AXMenu"] && ![role isEqual:@"AXList"] && ![role isEqual:@"AXListBox"]) continue;
        if ((result && ![result isEqual:node]) || ![attr(node, @"AXWindow") isEqual:window]) return nil;
        result = node;
    }
    return result;
}

@interface UACSendContext : NSObject
@property(strong) NSRunningApplication *app;
@property(strong) id application, window, page, composer, field, button;
@property(copy) NSString *path, *session, *message, *requestedModel;
@property(strong) id picker, modelOption;
@property(weak) NSWindow *origin;
@property uint64_t inputs;
@property BOOL requestedUI;
@property BOOL attempted;
@end

@implementation UACSendContext
- (pid_t)frontPID {
    return NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
}

- (BOOL)canvasInFront {
    return self.frontPID == NSProcessInfo.processInfo.processIdentifier;
}

- (BOOL)hostTookFocus {
    return self.requestedUI && self.app && !self.app.terminated && self.frontPID == self.app.processIdentifier
        && self.inputs == interactionCount();
}

// AXFocusedWindow belongs to the signed app, even while Canvas is active.
// Some apps expose only AXMainWindow while inactive. Require a unique
// non-minimized window in that case. Never search arbitrary background tabs.
- (id)targetWindow {
    if (!self.app || self.app.terminated) return nil;
    AXError status = kAXErrorFailure;
    id window = readAttr(self.application, @"AXFocusedWindow", &status);
    if (!window && status == kAXErrorNoValue && [self canvasInFront]) {
        NSArray *windows = attr(self.application, @"AXWindows");
        if (![windows isKindOfClass:NSArray.class] || windows.count != 1) return nil;
        window = attr(self.application, @"AXMainWindow");
        if (![window isEqual:windows.firstObject] ||
            ![attr(window, @"AXMinimized") isEqual:@NO]) return nil;
    }
    id sheets = attr(window, @"AXSheets");
    if ([attr(window, @"AXMinimized") isEqual:@YES] ||
        (sheets && (![sheets isKindOfClass:NSArray.class] || [sheets count]))) return nil;
    return window;
}

- (BOOL)onTarget {
    if (!self.page || ![self.window isEqual:[self targetWindow]]) return NO;
    id url = attr(self.page, @"AXURL");
    if ([url isKindOfClass:NSString.class]) url = [NSURL URLWithString:url];
    return matches(url, self.path, self.session) && ([self canvasInFront] || [self hostTookFocus]);
}

- (BOOL)locateChatBefore:(NSTimeInterval)end {
    self.window = [self targetWindow];
    self.page = self.window ? findGroup(self.window, YES, end) : nil;
    return [self onTarget];
}

- (void)openChat:(NSURL *)link {
    NSWorkspaceOpenConfiguration *options = [NSWorkspaceOpenConfiguration configuration];
    options.activates = NO;
    [NSWorkspace.sharedWorkspace openURLs:@[link] withApplicationAtURL:self.app.bundleURL
        configuration:options completionHandler:nil];
}

- (BOOL)selectChat:(NSURL *)link before:(NSTimeInterval)end {
    if (![self canvasInFront]) return NO;
    self.inputs = interactionCount();
    // Reusing the right tab avoids even a non-activating deep link, which
    // Conductor itself may handle by making its window key.
    if (![self locateChatBefore:end]) {
        if (![self canvasInFront] || !self.app.bundleURL ||
            NSProcessInfo.processInfo.systemUptime >= end) return NO;
        self.requestedUI = YES;
        [self openChat:link];
        do {
            [NSThread sleepForTimeInterval:0.1];
            if (NSProcessInfo.processInfo.systemUptime >= end ||
                (![self canvasInFront] && ![self hostTookFocus])) return NO;
        } while (![self locateChatBefore:end]);
    }
    // Once matched, pin this window and page even while the editor loads.
    [NSThread sleepForTimeInterval:0.2];
    while (NSProcessInfo.processInfo.systemUptime < end && [self onTarget]) {
        self.composer = findGroup(self.page, NO, end);
        if (self.composer) return [self onTarget];
        [NSThread sleepForTimeInterval:0.1];
    }
    return NO;
}

- (void)restoreCanvasIfNeeded {
    if (![self hostTookFocus] || ![self onTarget]) return;
    // Check again on the main thread. Never activate over another app, a
    // subsequent user action, or a window the user has closed or minimized.
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 0.5;
    dispatch_async(dispatch_get_main_queue(), ^{
        NSWindow *origin = self.origin;
        if (NSProcessInfo.processInfo.systemUptime > deadline || !origin.visible ||
            origin.miniaturized || NSApp.hidden || ![self hostTookFocus]) return;
        if (@available(macOS 14.0, *)) [NSApp activate];
        else [NSApp activateIgnoringOtherApps:YES];
    });
}

// Identify one editor and its sibling control inside this particular composer.
// Never fall back to a similarly named control elsewhere in the document.
- (BOOL)bindControls {
    NSMutableArray *queue = [NSMutableArray arrayWithObject:self.composer];
    id field = nil, button = nil;
    for (NSUInteger i=0; i<queue.count; i++) {
        if (queue.count > 72) return NO;
        id node = queue[i];
        NSString *role = attr(node, @"AXRole");
        if (!role) return NO;
        if ([role isEqual:@"AXTextArea"] || [role isEqual:@"AXTextField"]) {
            if (field) return NO;
            field = node;
        } else if ([role isEqual:@"AXButton"]) {
            NSString *name = label(node);
            if (isSend(name)) {
                if (button) return NO;
                button = node;
            } else if ([name localizedCaseInsensitiveContainsString:@"remove"] ||
                       [name localizedCaseInsensitiveContainsString:@"attachment"] ||
                       [name localizedCaseInsensitiveContainsString:@"clear"] ||
                       [name localizedCaseInsensitiveContainsString:@"cancel"]) return NO;
        } else if ([role isEqual:@"AXGroup"] || [role isEqual:@"AXScrollArea"]) {
            [queue addObjectsFromArray:children(node)];
        } else if ([role isEqual:@"AXList"] || [role isEqual:@"AXWebArea"]) return NO;
    }
    if (!field || !button || !writable(field)) return NO;
    if (self.field && ![self.field isEqual:field]) return NO;
    if (![self.window isEqual:attr(field, @"AXWindow")] ||
        ![self.window isEqual:attr(button, @"AXWindow")]) return NO;
    self.field = field;
    self.button = button;
    return YES;
}

- (BOOL)ready {
    return [self onTarget] && [self bindControls] && [attr(self.button, @"AXEnabled") isEqual:@YES]
        && exact(attr(self.field, @"AXValue"), self.message) && [self onTarget];
}

- (BOOL)emptyComposer {
    return self.inputs == interactionCount() && [self onTarget] && [self bindControls]
        && [attr(self.button, @"AXEnabled") isEqual:@NO] && blank(self.field);
}

- (BOOL)preparePicker:(NSURL *)link current:(NSString *)current model:(NSString *)model {
    if (self.message || [modelLabel(current) isEqual:modelLabel(model)] ||
        ![self selectChat:link before:NSProcessInfo.processInfo.systemUptime + 5] ||
        ![self emptyComposer]) return NO;
    self.picker = modelControl(self.composer, self.window, current, NO);
    if (!self.picker || [self.picker isEqual:self.button] || ![self onTarget] ||
        self.inputs != interactionCount() || ownedMenu(self.picker, self.window)) return NO;
    self.requestedModel = model;
    self.requestedUI = YES;
    if (AXUIElementPerformAction((__bridge AXUIElementRef)self.picker,kAXPressAction) != kAXErrorSuccess) return NO;
    for (int i=0; i<10; i++) {
        [NSThread sleepForTimeInterval:0.08];
        if (![self onTarget] || self.inputs != interactionCount()) return NO;
        id menu = ownedMenu(self.picker, self.window);
        if (menu) {
            self.modelOption = modelControl(menu, self.window, model, YES);
            return self.modelOption != nil;
        }
    }
    return NO;
}

- (BOOL)prepareChat:(NSURL *)link reason:(int *)reason {
    *reason = 2;
    if (![self selectChat:link before:NSProcessInfo.processInfo.systemUptime + 5]) return NO;
    *reason = 3;
    if (![self bindControls] || ![attr(self.button, @"AXEnabled") isEqual:@NO] ||
        !blank(self.field) || ![self onTarget]) return NO;
    *reason = 4;
    // Set exactly one bound native value. If the target changes, leave the draft
    // untouched for manual review rather than trying to clean up another tab.
    self.requestedUI = YES;
    if (AXUIElementSetAttributeValue((__bridge AXUIElementRef)self.field, kAXValueAttribute,
            (__bridge CFStringRef)self.message) != kAXErrorSuccess) return NO;
    for (int i=0; i<10; i++) {
        [NSThread sleepForTimeInterval:0.08];
        if (![self onTarget]) return NO;
        if ([self ready]) return YES;
    }
    return NO;
}
@end

static NSRunningApplication *conductor(void) {
    NSArray *apps = [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.conductor.app"];
    return apps.count == 1 && signedConductor(apps.firstObject) ? apps.firstObject : nil;
}

static UACSendContext *context(const char *project, const char *workspace, const char *session) {
    if (!AXIsProcessTrusted()) return nil;
    UACSendContext *ctx = [UACSendContext new];
    // This command normally runs on a Tauri blocking worker.
    void (^captureOrigin)(void) = ^{ ctx.origin = NSApp.keyWindow; };
    if (NSThread.isMainThread) captureOrigin();
    else dispatch_sync(dispatch_get_main_queue(), captureOrigin);
    ctx.app = conductor();
    if (!ctx.app) return nil;
    ctx.session = @(session);
    ctx.path = [NSString stringWithFormat:@"/project/%s/workspace/%s", project, workspace];
    ctx.application = CFBridgingRelease(AXUIElementCreateApplication(ctx.app.processIdentifier));
    if (!ctx.application) return nil;
    AXUIElementRef application = (__bridge AXUIElementRef)ctx.application;
    AXUIElementSetMessagingTimeout(application, 0.65);
    AXUIElementSetAttributeValue(application, CFSTR("AXManualAccessibility"), kCFBooleanTrue);
    return ctx;
}

void *canvas_prepare_model(const char *project, const char *workspace, const char *session,
                           const char *current, const char *model) {
    @autoreleasepool {
        UACSendContext *ctx = context(project, workspace, session);
        NSString *link = [NSString stringWithFormat:@"conductor://workspace?id=%s&session=%s",workspace,session];
        if (![ctx preparePicker:[NSURL URLWithString:link] current:@(current) model:@(model)]) {
            [ctx restoreCanvasIfNeeded];
            return NULL;
        }
        return (__bridge_retained void *)ctx;
    }
}

bool canvas_press_model(void *handle) {
    @autoreleasepool {
        UACSendContext *ctx = (__bridge UACSendContext *)handle;
        if (!ctx || ctx.attempted || ctx.message || !ctx.modelOption || ![ctx emptyComposer]) return false;
        id menu = ownedMenu(ctx.picker, ctx.window);
        if (!menu || ![ctx.modelOption isEqual:modelControl(menu, ctx.window, ctx.requestedModel, YES)]
            || ![ctx onTarget] || ctx.inputs != interactionCount()) return false;
        ctx.attempted = YES;
        AXError status = AXUIElementPerformAction((__bridge AXUIElementRef)ctx.modelOption, kAXPressAction);
        [ctx restoreCanvasIfNeeded];
        return status == kAXErrorSuccess;
    }
}

void *canvas_prepare_message(const char *project, const char *workspace, const char *session,
                             const char *text, int *reason) {
    @autoreleasepool {
        *reason = 1;
        UACSendContext *ctx = context(project, workspace, session);
        if (!ctx) return NULL;
        ctx.message = @(text);
        NSString *link = [NSString stringWithFormat:@"conductor://workspace?id=%s&session=%s",workspace,session];
        if (![ctx prepareChat:[NSURL URLWithString:link] reason:reason]) {
            [ctx restoreCanvasIfNeeded];
            return NULL;
        }
        return (__bridge_retained void *)ctx;
    }
}

bool canvas_press_message(void *handle) {
    @autoreleasepool {
        UACSendContext *ctx = (__bridge UACSendContext *)handle;
        if (!ctx || ctx.attempted || ![ctx ready]) return false;
        ctx.attempted = YES;
        AXUIElementPerformAction((__bridge AXUIElementRef)ctx.button, kAXPressAction);
        // Some hosts process focus changes on the next UI tick.
        if ([ctx canvasInFront]) [NSThread sleepForTimeInterval:0.08];
        [ctx restoreCanvasIfNeeded];
        // A failed IPC response can still mean a delivered AXPress.
        return true;
    }
}

void canvas_release_message(void *handle) {
    @autoreleasepool {
        UACSendContext *ctx = CFBridgingRelease(handle);
        // The final database check may have stopped the send before AXPress.
        if (!ctx.attempted) [ctx restoreCanvasIfNeeded];
    }
}
