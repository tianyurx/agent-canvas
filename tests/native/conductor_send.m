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
        puts("Conductor fixture passed. One simulated press, no real UI.");
    }
}
