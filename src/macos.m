#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

extern const char *dispatch_player(const char *action);
extern void release_result(const char *json);

static NSString *playerScript(const char *json) {
    return [NSString stringWithFormat:@"receive(%@)",[NSString stringWithUTF8String:json]];
}

#ifdef PLAYER_TEST
bool check_bridge(const char *json, const char *expected) {
    @autoreleasepool {
        return strcmp(playerScript(json).UTF8String, expected) == 0;
    }
}
#endif

@interface PlayerWindow : NSObject <NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate>
@property(strong) NSWindow *window;
@property(strong) WKWebView *web;
@property(strong) NSURL *root;
@property(strong) NSTimer *timer;
- (void)send:(NSDictionary *)message;
@end

@interface PlayerView : WKWebView
@property(weak) PlayerWindow *player;
@end

@implementation PlayerView
- (NSArray<NSURL *> *)droppedFiles:(id<NSDraggingInfo>)sender {
    return [sender.draggingPasteboard readObjectsForClasses:@[NSURL.class]
        options:@{NSPasteboardURLReadingFileURLsOnlyKey:@YES}];
}
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
    return [self droppedFiles:sender].count ? NSDragOperationCopy : NSDragOperationNone;
}
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
    return [self draggingEntered:sender];
}
- (BOOL)prepareForDragOperation:(id<NSDraggingInfo>)sender {
    return [self droppedFiles:sender].count > 0;
}
- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
    NSArray *files = [self droppedFiles:sender];
    if (!files.count) return NO;
    [self.player send:@{@"cmd":@"import", @"paths":[files valueForKey:@"path"]}];
    return YES;
}
@end

@implementation PlayerWindow
// The WebKit header is 64 points high. Keep the actual AppKit controls and
// their hit targets centered in that row. Full screen owns its own title bar.
- (void)alignWindowButtons {
    NSWindow *window = self.window;
    if (window.styleMask & NSWindowStyleMaskFullScreen) return;
    NSButton *close = [window standardWindowButton:NSWindowCloseButton];
    NSView *bar = close.superview.superview;
    if (!bar || bar == window.contentView.superview) return;

    NSRect frame = bar.frame;
    if (NSHeight(frame) < 64) {
        frame.origin.y = NSMaxY(frame) - 64;
        frame.size.height = 64;
        bar.frame = frame;
    }
    const NSWindowButton types[] = {NSWindowCloseButton, NSWindowMiniaturizeButton, NSWindowZoomButton};
    for (NSInteger i = 0; i < 3; i++) {
        NSButton *button = [window standardWindowButton:types[i]];
        NSPoint center = NSMakePoint(27 + 23*i, NSHeight(window.frame) - 32);
        center = [button.superview convertPoint:center fromView:nil];
        NSPoint origin = NSMakePoint(center.x - NSWidth(button.frame)/2,
                                     center.y - NSHeight(button.frame)/2);
        if (!NSEqualPoints(origin, button.frame.origin)) [button setFrameOrigin:origin];
    }
}
- (void)windowDidResize:(NSNotification *)note { [self alignWindowButtons]; }
- (void)windowDidBecomeKey:(NSNotification *)note { [self alignWindowButtons]; }
- (void)windowDidExitFullScreen:(NSNotification *)note { [self alignWindowButtons]; }

- (void)send:(NSDictionary *)message {
    NSData *data = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    const char *result = dispatch_player(json.UTF8String);
    if (!result) return;
    NSString *script = playerScript(result);
    release_result(result);
    [self.web evaluateJavaScript:script completionHandler:^(id __unused value, NSError *error){
        if(error) NSLog(@"UI: %@",error);
    }];
}
- (void)showShortcuts:(id)sender {
    [self.web evaluateJavaScript:@"showShortcuts()" completionHandler:nil];
}
- (void)choose:(id)sender {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowsMultipleSelection = YES;
    panel.canChooseDirectories = YES;
    panel.canChooseFiles = YES;
    panel.prompt = @"Добавить";
    panel.message = @"Выберите аудиофайлы или папки с музыкой";
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result){
        if (result == NSModalResponseOK)
            [self send:@{@"cmd":@"import", @"paths":[panel.URLs valueForKey:@"path"]}];
    }];
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (!message.frameInfo.isMainFrame || ![message.body isKindOfClass:NSDictionary.class]) return;
    NSString *cmd = message.body[@"cmd"];
    if ([cmd isEqual:@"choose"]) [self choose:nil];
    else if ([cmd isEqual:@"fullscreen"]) [self.window toggleFullScreen:nil];
    else if (![cmd isEqual:@"import"]) [self send:message.body];
}
- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))handler {
    handler([action.request.URL isEqual:self.root] ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)navigation {
    [self send:@{@"cmd":@"init"}];
    [self.timer invalidate];
    self.timer = [NSTimer scheduledTimerWithTimeInterval:0.2 repeats:YES block:^(NSTimer *__unused timer){
        [self send:@{@"cmd":@"tick"}];
    }];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)web { [web reload]; }
- (void)applicationDidFinishLaunching:(NSNotification *)note {
    NSApp.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    NSMenu *bar = [NSMenu new];
    NSMenu *app = [NSMenu new];
    [[bar addItemWithTitle:@"" action:nil keyEquivalent:@""] setSubmenu:app];
    [app addItemWithTitle:@"Добавить музыку…" action:@selector(choose:) keyEquivalent:@"o"].target = self;
    [app addItemWithTitle:@"Свернуть" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    [app addItemWithTitle:@"Скрыть Spotifuck" action:@selector(hide:) keyEquivalent:@"h"];
    [app addItemWithTitle:@"Закрыть окно" action:@selector(performClose:) keyEquivalent:@"w"];
    [app addItemWithTitle:@"Завершить Spotifuck" action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenu *edit = [[NSMenu alloc] initWithTitle:@"Правка"];
    [[bar addItemWithTitle:@"Правка" action:nil keyEquivalent:@""] setSubmenu:edit];
    [edit addItemWithTitle:@"Отменить" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"Вырезать" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Копировать" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Вставить" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Выделить всё" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSMenu *help = [[NSMenu alloc] initWithTitle:@"Справка"];
    [[bar addItemWithTitle:@"Справка" action:nil keyEquivalent:@""] setSubmenu:help];
    [help addItemWithTitle:@"Сочетания клавиш" action:@selector(showShortcuts:) keyEquivalent:@"/"].target = self;
    NSApp.mainMenu = bar;
    NSApp.helpMenu = help;

    NSRect screen = NSScreen.mainScreen.visibleFrame;
    NSRect rect = NSMakeRect(0,0,MIN(1450,screen.size.width-50),MIN(940,screen.size.height-40));
    self.window = [[NSWindow alloc] initWithContentRect:rect styleMask:
        NSWindowStyleMaskTitled | NSWindowStyleMaskResizable | NSWindowStyleMaskClosable |
        NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskFullSizeContentView
        backing:NSBackingStoreBuffered defer:NO];
    self.window.title = @"Spotifuck";
    self.window.titlebarAppearsTransparent = YES;
    self.window.titleVisibility = NSWindowTitleHidden;
    self.window.backgroundColor = NSColor.blackColor;
    self.window.minSize = NSMakeSize(850,560);
    self.window.releasedWhenClosed = NO;
    self.window.delegate = self;
    [self.window center];
    [self.window setFrameAutosaveName:@"Player"];
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    [config.userContentController addScriptMessageHandler:self name:@"player"];
    PlayerView *view = [[PlayerView alloc] initWithFrame:rect configuration:config];
    view.player = self;
    [view registerForDraggedTypes:@[NSPasteboardTypeFileURL]];
    self.web = view;
    self.web.navigationDelegate = self;
    self.web.underPageBackgroundColor = NSColor.blackColor;
    self.window.contentView = self.web;
    [self.web loadFileURL:self.root allowingReadAccessToURL:self.root.URLByDeletingLastPathComponent];
    [self.window makeKeyAndOrderFront:nil];
    [self alignWindowButtons];
    [NSApp activateIgnoringOtherApps:YES];
}
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }
@end

void run_window(const char *path) {
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        PlayerWindow *delegate = [PlayerWindow new];
        delegate.root = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
        app.delegate = delegate;
        [app run];
    }
}
