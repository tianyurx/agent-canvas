// Only an explicit Canvas send enters this code. No keystrokes, clipboard,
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

static id attr(id node, NSString *key) {
    if (!node) return nil;
    CFTypeRef out = NULL;
    if (AXUIElementCopyAttributeValue((__bridge AXUIElementRef)node,
            (__bridge CFStringRef)key, &out) != kAXErrorSuccess) return nil;
    return CFBridgingRelease(out);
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

@interface UACSendContext : NSObject
@property(strong) NSRunningApplication *app;
@property(strong) id application, window, page, composer, field, button;
@property(copy) NSString *path, *session, *message;
@property BOOL attempted;
@end

@implementation UACSendContext
- (BOOL)onTarget {
    if (self.app.terminated ||
        NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier != self.app.processIdentifier ||
        ![self.window isEqual:attr(self.application, @"AXFocusedWindow")] ||
        !self.page) return NO;
    id url = attr(self.page, @"AXURL");
    if ([url isKindOfClass:NSString.class]) url = [NSURL URLWithString:url];
    return matches(url, self.path, self.session);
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
@end

static NSRunningApplication *conductor(void) {
    NSArray *apps = [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.conductor.app"];
    return apps.count == 1 && signedConductor(apps.firstObject) ? apps.firstObject : nil;
}

void *canvas_prepare_message(const char *project, const char *workspace, const char *session,
                             const char *text, int *reason) {
    @autoreleasepool {
        *reason = 1;
        if (!AXIsProcessTrusted()) return NULL;
        UACSendContext *ctx = [UACSendContext new];
        ctx.app = conductor();
        if (!ctx.app) return NULL;
        ctx.session = @(session);
        ctx.path = [NSString stringWithFormat:@"/project/%s/workspace/%s", project, workspace];
        ctx.message = @(text);
        ctx.application = CFBridgingRelease(AXUIElementCreateApplication(ctx.app.processIdentifier));
        if (!ctx.application) return NULL;
        AXUIElementRef application = (__bridge AXUIElementRef)ctx.application;
        AXUIElementSetMessagingTimeout(application, 0.65);
        AXUIElementSetAttributeValue(application, CFSTR("AXManualAccessibility"), kCFBooleanTrue);
        NSString *link = [NSString stringWithFormat:@"conductor://workspace?id=%s&session=%s",workspace,session];
        NSWorkspaceOpenConfiguration *options = [NSWorkspaceOpenConfiguration configuration];
        options.activates = YES;
        if (!ctx.app.bundleURL) return NULL;
        [NSWorkspace.sharedWorkspace openURLs:@[[NSURL URLWithString:link]]
            withApplicationAtURL:ctx.app.bundleURL configuration:options completionHandler:nil];
        *reason = 2;
        NSTimeInterval end = NSProcessInfo.processInfo.systemUptime + 5;
        while (NSProcessInfo.processInfo.systemUptime < end) {
            [NSThread sleepForTimeInterval:0.1];
            ctx.window = attr(ctx.application, @"AXFocusedWindow");
            if (!ctx.window) continue;
            ctx.page = findGroup(ctx.window, YES, end);
            if (![ctx onTarget]) continue;
            [NSThread sleepForTimeInterval:0.2];
            if (![ctx onTarget]) return NULL;
            ctx.composer = findGroup(ctx.page, NO, end);
            if (ctx.composer) break;
        }
        if (!ctx.composer || ![ctx onTarget]) return NULL;
        *reason = 3;
        if (![ctx bindControls] || ![attr(ctx.button, @"AXEnabled") isEqual:@NO] ||
            !blank(ctx.field) || ![ctx onTarget]) return NULL;
        *reason = 4;
        // Set exactly one bound native value. If we lose focus, leave the draft
        // untouched for manual review rather than trying to clean up another tab.
        if (AXUIElementSetAttributeValue((__bridge AXUIElementRef)ctx.field, kAXValueAttribute,
                (__bridge CFStringRef)ctx.message) != kAXErrorSuccess) return NULL;
        for (int i=0; i<10; i++) {
            [NSThread sleepForTimeInterval:0.08];
            if (![ctx onTarget]) return NULL;
            if ([ctx ready]) return (__bridge_retained void *)ctx;
        }
        return NULL;
    }
}

bool canvas_press_message(void *handle) {
    @autoreleasepool {
        UACSendContext *ctx = (__bridge UACSendContext *)handle;
        if (!ctx || ctx.attempted || ![ctx ready]) return false;
        ctx.attempted = YES;
        AXUIElementPerformAction((__bridge AXUIElementRef)ctx.button, kAXPressAction);
        // A failed IPC response can still mean a delivered AXPress.
        return true;
    }
}

void canvas_release_message(void *handle) {
    @autoreleasepool { (void)CFBridgingRelease(handle); }
}
