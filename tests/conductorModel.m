// macOS only. This fixture uses dictionaries in place of live AX elements.
// It never opens Conductor, reads a user's UI, requests access or sends a draft.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <assert.h>

static AXError fixtureRead(AXUIElementRef node, CFStringRef key, CFTypeRef *out) {
    id value = ((__bridge NSDictionary *)node)[(__bridge NSString *)key];
    *out = (__bridge_retained CFTypeRef)value;
    return value ? kAXErrorSuccess : kAXErrorNoValue;
}
static NSMutableArray *actions;
static id linkedMenu;
static AXError fixtureAction(AXUIElementRef node, CFStringRef action) {
    assert(CFEqual(action,kAXPressAction));
    id pressed=(__bridge id)node;
    if (linkedMenu && [pressed[@"AXRole"] isEqual:@"AXPopUpButton"]) pressed[@"AXLinkedUIElements"]=@[linkedMenu];
    [actions addObject:pressed];
    return kAXErrorSuccess;
}
#define AXUIElementCopyAttributeValue fixtureRead
#define AXUIElementPerformAction fixtureAction
#define CGEventSourceCounterForEventType(source,event) 0
#import "../src-tauri/src/conductor_send.m"

@interface Fixture : UACSendContext
@property BOOL changed;
@end
@implementation Fixture
- (BOOL)selectChat:(NSURL *)url before:(NSTimeInterval)end { return YES; }
- (BOOL)emptyComposer { return !self.changed; }
- (BOOL)onTarget { return !self.changed; }
- (void)restoreCanvasIfNeeded {}
@end

static NSDictionary *control(NSString *role, NSString *name) {
    return @{@"AXRole":role,@"AXTitle":name,@"AXWindow":@"A",@"AXEnabled":@YES};
}
int main(void) {
    @autoreleasepool {
        actions=[NSMutableArray new];
        Fixture *ctx=[Fixture new];
        ctx.window=@"A";
        id correct=control(@"AXMenuItem",@"Opus 5.5");
        id suffix=control(@"AXMenuItem",@"Opus 5.5 1m");
        NSMutableDictionary *menu=[control(@"AXMenu",@"Models") mutableCopy];
        menu[@"AXChildren"]=@[suffix,correct];
        NSMutableDictionary *picker=[control(@"AXPopUpButton",@"Fable 5.2") mutableCopy];
        ctx.button=control(@"AXButton",@"Send message");
        ctx.composer=@{@"AXRole":@"AXGroup",@"AXChildren":@[ctx.button,picker]};
        assert(modelControl(menu,ctx.window,@"opus-5-5",YES)==correct);
        assert(modelControl(menu,ctx.window,@"opus-5-5-1m",YES)==suffix);
        assert(!modelControl(menu,@"B",@"opus-5-5",YES));
        assert(!modelControl(ctx.composer,ctx.window,@"send-message",NO));
        assert(![ctx preparePicker:nil current:@"fable-5-3" model:@"opus-5-5"]);
        assert(actions.count==0);
        linkedMenu=menu;
        assert([ctx preparePicker:nil current:@"fable-5-2" model:@"opus-5-5"]);
        assert(actions.count==1 && actions.firstObject==picker);
        [actions removeAllObjects];
        assert(ownedMenu(picker,@"A")==menu);
        assert(!ownedMenu(picker,@"B"));
        void *handle=(__bridge void *)ctx;
        menu[@"AXChildren"]=@[correct,correct];
        assert(!canvas_press_model(handle));
        menu[@"AXChildren"]=@[suffix];
        assert(!canvas_press_model(handle));
        menu[@"AXChildren"]=@[correct];
        ctx.changed=YES;
        assert(!canvas_press_model(handle));
        assert(actions.count==0);
        ctx.changed=NO;
        assert(canvas_press_model(handle));
        assert(!canvas_press_model(handle));
        assert(actions.count==1 && actions.firstObject==correct);
        puts("PASS: full labels, scoped menu, duplicates, target drift, one selection, zero sends");
    }
}
