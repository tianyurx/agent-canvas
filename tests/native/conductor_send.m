// Isolated fake accessibility tree. No window creation, permissions, live
// process queries, clipboard, mouse events or provider calls.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Security/Security.h>
#include <assert.h>
static int presses;
static id expected;
static AXError readFixture(AXUIElementRef node, CFStringRef key, CFTypeRef *out) {
    NSDictionary *attrs = (__bridge NSDictionary *)node;
    id value = attrs[(__bridge NSString *)key];
    if (!value) return kAXErrorNoValue;
    *out = CFBridgingRetain(value);
    return kAXErrorSuccess;
}
static AXError settable(AXUIElementRef node, CFStringRef key, Boolean *result) {
    *result = true;
    return kAXErrorSuccess;
}
static AXError countPress(AXUIElementRef node, CFStringRef action) {
    assert((__bridge id)node == expected && CFEqual(action, kAXPressAction));
    presses++;
    return kAXErrorCannotComplete; // timeout after an ambiguous press
}
static int writes, opens, activations;
static uint32_t inputs;
static pid_t foreground;
static BOOL focusOnOpen;
static NSString *destination;
static NSMutableDictionary *page;
static dispatch_block_t pending;

@interface Host : NSObject
@end
@implementation Host
- (BOOL)isTerminated { return NO; }
- (pid_t)processIdentifier { return 123456; }
- (NSURL *)bundleURL { return [NSURL fileURLWithPath:@"/fixture/Conductor.app"]; }
@end

@interface Desktop : NSObject
@property(getter=isVisible) BOOL visible;
@property(getter=isMiniaturized) BOOL miniaturized;
@property(getter=isHidden) BOOL hidden;
@property(strong) NSWindow *keyWindow;
@end
static Desktop *desktop;
@implementation Desktop
+ (instancetype)sharedWorkspace { return desktop; }
- (Desktop *)frontmostApplication { return self; }
- (pid_t)processIdentifier { return foreground; }
- (void)openURLs:(NSArray *)urls withApplicationAtURL:(NSURL *)app
    configuration:(NSWorkspaceOpenConfiguration *)config completionHandler:(id)handler {
    assert(!config.activates && [app isEqual:[Host new].bundleURL]);
    assert(urls.count == 1 && [[urls.firstObject absoluteString] isEqual:@"conductor://workspace?id=W&session=S"]);
    opens++;
    page[@"AXURL"] = destination;
    if (focusOnOpen) foreground = [Host new].processIdentifier;
}
- (void)activate { activations++; }
- (void)activateIgnoringOtherApps:(BOOL)flag { assert(flag); activations++; }
@end

static AXError writeFixture(AXUIElementRef node, CFStringRef key, CFTypeRef value) {
    assert(CFEqual(key, kAXValueAttribute));
    NSMutableDictionary *editor = (__bridge NSMutableDictionary *)node;
    editor[@"AXValue"] = (__bridge id)value;
    expected[@"AXEnabled"] = @YES;
    writes++;
    return kAXErrorSuccess;
}
#define AXUIElementSetAttributeValue writeFixture
#define CGEventSourceCounterForEventType(state,type) ((type)==kCGEventKeyDown ? inputs : 0)
#define NSWorkspace Desktop
#undef NSApp
#define NSApp desktop
#define dispatch_async(queue,block) (pending = [block copy])
#define AXUIElementCopyAttributeValue readFixture
#define AXUIElementIsAttributeSettable settable
#define AXUIElementPerformAction countPress
#import "../../src-tauri/src/conductor_send.m"

@interface Fixture : UACSendContext
@property BOOL active;
@end
@implementation Fixture
- (BOOL)onTarget {return self.active;}
@end

int main(void) {
    @autoreleasepool {
        NSString *path=@"/project/P/workspace/W";
        NSString *good=@"tauri://localhost/project/P/workspace/W?activeTabType=session&sessionId=S";
        assert(matches([NSURL URLWithString:good],path,@"S"));
        assert(!matches([NSURL URLWithString:good],path,@"other"));
        assert(!matches([NSURL URLWithString:good],@"/project/P/workspace/Z",@"S"));
        for (NSString *input in @[[good stringByAppendingString:@"&sessionId=S"],
            [good stringByAppendingString:@"&activeTabType=session"],
            [good stringByReplacingOccurrencesOfString:@"localhost" withString:@"elsewhere"],
            [good stringByReplacingOccurrencesOfString:@"tauri" withString:@"https"],
            [good stringByReplacingOccurrencesOfString:@"=session&" withString:@"=file&"]]) {
            assert(!matches([NSURL URLWithString:input],path,@"S"));
        }
        Fixture *f=[Fixture new];
        f.window=@"window";
        NSMutableDictionary *field=[@{@"AXRole":@"AXTextArea",@"AXWindow":f.window,
            @"AXValue":@"What do you want to work on?\n"} mutableCopy];
        NSMutableDictionary *send=[@{@"AXRole":@"AXButton",@"AXWindow":f.window,
            @"AXDescription":@"Send message ↵",@"AXEnabled":@NO} mutableCopy];
        expected=send;
        NSMutableArray *controls=[@[field,send] mutableCopy];
        f.composer=@{@"AXRole":@"AXGroup",@"AXDescription":@"composer",@"AXChildren":controls};
        f.page=@{@"AXRole":@"AXWebArea",@"AXChildren":@[
            @{@"AXRole":@"AXWebArea",@"AXChildren":@[f.composer]},
            @{@"AXRole":@"AXGroup",@"AXChildren":@[f.composer]}]};
        assert(findGroup(f.page,NO,NSProcessInfo.processInfo.systemUptime+2)==f.composer);
        f.message=@"复查\n✅";
        void *ptr=(__bridge void *)f;
        f.active=YES;
        assert([f bindControls] && blank(field));
        assert(!canvas_press_message(ptr));
        field[@"AXValue"]=@"existing draft";
        send[@"AXEnabled"]=@YES;
        assert(!blank(field) && !canvas_press_message(ptr));
        field[@"AXValue"]=f.message;
        assert([f ready]);
        f.active=NO;
        assert(!canvas_press_message(ptr));
        f.active=YES;
        field[@"AXWindow"]=@"another";
        assert(!canvas_press_message(ptr));
        field[@"AXWindow"]=f.window;
        [controls addObject:@{@"AXRole":@"AXButton",@"AXTitle":@"Remove attachment"}];
        assert(!canvas_press_message(ptr));
        [controls removeLastObject];
        [controls addObject:send];
        assert(!canvas_press_message(ptr));
        [controls removeLastObject];
        assert(presses==0 && canvas_press_message(ptr));
        assert(!canvas_press_message(ptr) && presses==1);
        // Reuse the exact inactive tab, including the single-main-window case.
        desktop=[Desktop new];
        desktop.visible=YES;
        foreground=NSProcessInfo.processInfo.processIdentifier;
        destination=good;
        NSURL *link=[NSURL URLWithString:@"conductor://workspace?id=W&session=S"];
        NSMutableDictionary *editor=[@{@"AXRole":@"AXTextArea",@"AXValue":@""} mutableCopy];
        expected=[@{@"AXRole":@"AXButton",@"AXTitle":@"Send message",@"AXEnabled":@NO} mutableCopy];
        page=[@{@"AXRole":@"AXWebArea",@"AXURL":good,@"AXChildren":@[
            @{@"AXRole":@"AXGroup",@"AXTitle":@"composer",@"AXChildren":@[editor,expected]}]} mutableCopy];
        NSMutableDictionary *window=[@{@"AXRole":@"AXWindow",@"AXMinimized":@NO,@"AXChildren":@[page]} mutableCopy];
        editor[@"AXWindow"]=expected[@"AXWindow"]=window;
        NSMutableDictionary *app=[@{@"AXWindows":@[window],@"AXMainWindow":window} mutableCopy];
        UACSendContext *(^makeContext)(void)=^{
            UACSendContext *ctx=[UACSendContext new];
            ctx.application=app;
            ctx.app=(id)[Host new];
            ctx.origin=(id)desktop;
            ctx.path=path;
            ctx.session=@"S";
            ctx.message=@"Review";
            return ctx;
        };
        UACSendContext *ctx=makeContext();
        int reason=0;
        app[@"AXWindows"]=@[window,@"other"];
        assert(![ctx targetWindow]);
        app[@"AXWindows"]=@[window];
        window[@"AXMinimized"]=@YES;
        assert(![ctx targetWindow]);
        window[@"AXMinimized"]=@NO;
        window[@"AXSheets"]=@[@"sheet"];
        assert(![ctx targetWindow]);
        [window removeObjectForKey:@"AXSheets"];
        assert([ctx prepareChat:link reason:&reason] && opens==0 && writes==1);
        void *handle=(__bridge void *)ctx;
        page[@"AXURL"]=[good stringByAppendingString:@"&sessionId=wrong"];
        assert(!canvas_press_message(handle));
        page[@"AXURL"]=good;
        foreground=543210;
        assert(!canvas_press_message(handle));
        assert(![makeContext() prepareChat:link reason:&reason] && reason==2 && !opens);
        foreground=NSProcessInfo.processInfo.processIdentifier;
        assert(canvas_press_message(handle) && !canvas_press_message(handle));
        assert(presses==2 && !pending && activations==0);
        // Different chat. Route once without requesting activation. Preserve drafts.
        app[@"AXFocusedWindow"]=window;
        page[@"AXURL"]=@"tauri://localhost/other";
        assert(![makeContext() prepareChat:link reason:&reason] && reason==3);
        assert(opens==1 && writes==1);
        editor[@"AXValue"]=@"";
        expected[@"AXEnabled"]=@NO;
        page[@"AXURL"]=@"tauri://localhost/other";
        ctx=makeContext();
        assert([ctx prepareChat:link reason:&reason] && opens==2 && writes==2);
        assert(canvas_press_message((__bridge void *)ctx) && presses==3 && !pending);
        assert(foreground==NSProcessInfo.processInfo.processIdentifier && activations==0);
        // A host that activates itself may return focus only while the user is idle.
        editor[@"AXValue"]=@"";
        expected[@"AXEnabled"]=@NO;
        page[@"AXURL"]=@"tauri://localhost/other";
        focusOnOpen=YES;
        ctx=makeContext();
        assert([ctx prepareChat:link reason:&reason] && opens==3 && writes==3);
        assert(canvas_press_message((__bridge void *)ctx) && presses==4 && pending);
        pending();
        assert(activations==1);
        foreground=543210;
        pending();
        foreground=ctx.app.processIdentifier;
        desktop.miniaturized=YES;
        pending();
        desktop.miniaturized=NO;
        inputs++;
        pending();
        pending=nil;
        [ctx restoreCanvasIfNeeded];
        assert(!pending && ![ctx onTarget] && activations==1);
        [editor removeObjectForKey:@"AXWindow"];
        [expected removeObjectForKey:@"AXWindow"];
        puts("Conductor fixture passed. Background reuse, inactive navigation, guarded return, no live UI.");
    }
}
