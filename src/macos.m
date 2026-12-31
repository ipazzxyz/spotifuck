#import <Cocoa/Cocoa.h>
#import <MediaPlayer/MediaPlayer.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <WebKit/WebKit.h>

uint32_t listening_day(void) {
    time_t now = time(NULL);
    struct tm day;
    localtime_r(&now, &day);
    return (day.tm_year+1900)*10000+(day.tm_mon+1)*100+day.tm_mday;
}

extern const char *dispatch_player(const char *action);
extern const char *read_cover(const char *key);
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

@interface PlayerWindow : NSObject <NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate>
@property(strong) NSWindow *window;
@property(strong) WKWebView *web;
@property(strong) NSURL *root;
@property(strong) NSTimer *timer;
@property(strong) NSOperationQueue *coverQueue;
@property(strong) NSURLSessionDataTask *lyricsTask;
@property(strong) NSURLSessionDataTask *catalogTask;
@property NSTimeInterval lastSearch;
@property(strong) NSMutableDictionary<NSString *,NSURLSessionDataTask *> *discoveryTasks;
@property(strong) NSURLSessionDataTask *mbTask;
@property(strong) NSMutableDictionary<NSString *, NSURL *> *mbLinks;
@property NSUInteger mbGeneration;
@property NSTimeInterval mbLastStart;
@property(strong) NSURLSessionDataTask *commonsTask;
@property(strong) NSURLSessionDownloadTask *musicTask;
@property(copy) NSNumber *commonsToken;
@property(copy) NSDictionary *commonsItems;
@property BOOL lyricsOwnsScreen;
@property(strong) NSStatusItem *status;
@property(copy) NSString *mediaCoverKey;
@property(strong) MPMediaItemArtwork *mediaCover;
@property(strong) NSMenuItem *trackItem;
@property(strong) NSMenuItem *toggleItem;
- (void)send:(NSDictionary *)message;
@end

@interface PlayerView : WKWebView
@property(weak) PlayerWindow *player;
@property CGFloat swipeX, swipeY;
@property BOOL swiping;
@end

@implementation PlayerView
- (void)scrollWheel:(NSEvent *)event {
    if (event.hasPreciseScrollingDeltas && event.phase != NSEventPhaseNone && !event.momentumPhase) {
        if (event.phase & NSEventPhaseBegan) {
            self.swipeX = self.swipeY = 0;
            self.swiping = NO;
        }
        self.swipeX += event.scrollingDeltaX;
        self.swipeY += fabs(event.scrollingDeltaY);
        if (!self.swiping && fabs(self.swipeX)>7 && fabs(self.swipeX)>2*self.swipeY)
            self.swiping = YES;
        if (self.swiping) {
            BOOL cancelled = (event.phase & NSEventPhaseCancelled) || self.swipeY>MAX(36,fabs(self.swipeX));
            BOOL end = cancelled || (event.phase & NSEventPhaseEnded);
            [self callAsyncJavaScript:@"swipeProgress(distance,end,cancelled)"
                arguments:@{@"distance":@(self.swipeX),@"end":@(end),@"cancelled":@(cancelled)}
                inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
            if (end) self.swiping = NO;
        }
    }
    [super scrollWheel:event];
}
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
#include "commons.inc"
#include "musicbrainz.inc"
#include "discovery.inc"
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
- (void)windowDidExitFullScreen:(NSNotification *)note {
    [self alignWindowButtons];
    self.lyricsOwnsScreen = NO;
    [self.web evaluateJavaScript:@"if(typeof closeLyrics==='function')closeLyrics()" completionHandler:nil];
}
- (void)fetchLyrics:(NSDictionary *)query {
    [self.lyricsTask cancel];
    NSURLComponents *url = [NSURLComponents componentsWithString:@"https://lrclib.net/api/get"];
    NSMutableArray *params = [NSMutableArray array];
    for (NSString *key in @[@"track_name",@"artist_name",@"album_name",@"duration"])
        [params addObject:[NSURLQueryItem queryItemWithName:key value:[query[key] description]]];
    url.queryItems = params;
    url.percentEncodedQuery = [url.percentEncodedQuery stringByReplacingOccurrencesOfString:@"+" withString:@"%2B"];
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url.URL];
    request.timeoutInterval = 15;
    [request setValue:@"Spotifuck v0.1.0-beta.3 (https://github.com/ipazzxyz/spotifuck)" forHTTPHeaderField:@"User-Agent"];
    self.lyricsTask = [NSURLSession.sharedSession dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *response, NSError *error){
        if (error.code == NSURLErrorCancelled) return;
        NSInteger status = [(NSHTTPURLResponse *)response statusCode];
        id record = !error && status == 200 && data.length && data.length < 2000000
            ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
        if (![record isKindOfClass:NSDictionary.class]) record = @{@"error":status == 404 ? @"missing" : @"network"};
        dispatch_async(dispatch_get_main_queue(), ^{
            [self.web callAsyncJavaScript:@"receiveLyrics(token,record)" arguments:@{@"token":query[@"token"],@"record":record}
                inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
        });
    }];
    [self.lyricsTask resume];
}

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
- (void)showSettings:(id)sender {
    [self.web evaluateJavaScript:@"openSection('settings')" completionHandler:nil];
}
- (void)showHelp:(id)sender {
    [self.web evaluateJavaScript:@"openSection('help')" completionHandler:nil];
}
- (void)choose:(id)sender {
    [self chooseMusicFoldersOnly:NO];
}
- (void)chooseMusicFoldersOnly:(BOOL)foldersOnly {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowsMultipleSelection = YES;
    panel.canChooseDirectories = YES;
    panel.canChooseFiles = !foldersOnly;
    panel.prompt = @"Добавить";
    panel.message = foldersOnly ? @"Выберите папки для сканирования при запуске" : @"Выберите аудиофайлы или папки с музыкой";
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result){
        if (result == NSModalResponseOK)
            [self send:@{@"cmd":foldersOnly ? @"addFolders" : @"import", @"paths":[panel.URLs valueForKey:@"path"]}];
    }];
}
- (void)searchCatalog:(NSDictionary *)body {
    NSNumber *token = body[@"token"];
    NSString *term = body[@"term"];
    if (![term isKindOfClass:NSString.class] || !term.length || ![token isKindOfClass:NSNumber.class]) return;
    void (^reply)(NSArray *, NSString *) = ^(NSArray *items, NSString *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self.web callAsyncJavaScript:@"receiveCatalog(token,items,error)"
                arguments:@{@"token":token,@"items":items,@"error":error}
                inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
        });
    };
    NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
    if (self.lastSearch && now - self.lastSearch < 3.1) { reply(@[],@"wait"); return; }
    self.lastSearch = now;
    [self.catalogTask cancel];
    NSURLComponents *url = [NSURLComponents componentsWithString:@"https://itunes.apple.com/search"];
    url.queryItems = @[[NSURLQueryItem queryItemWithName:@"term" value:term],
        [NSURLQueryItem queryItemWithName:@"country" value:NSLocale.currentLocale.countryCode ?: @"US"],
        [NSURLQueryItem queryItemWithName:@"media" value:@"music"],
        [NSURLQueryItem queryItemWithName:@"entity" value:@"song"],
        [NSURLQueryItem queryItemWithName:@"limit" value:@"12"]];
    url.percentEncodedQuery = [url.percentEncodedQuery stringByReplacingOccurrencesOfString:@"+" withString:@"%2B"];
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url.URL];
    request.timeoutInterval = 12;
    self.catalogTask = [NSURLSession.sharedSession dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *response, NSError *error){
        if (error.code == NSURLErrorCancelled) return;
        id json = !error && data.length && data.length < 2000000 && [(NSHTTPURLResponse *)response statusCode]==200
            ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
        NSArray *items = [json isKindOfClass:NSDictionary.class] ? [(NSDictionary *)json objectForKey:@"results"] : nil;
        if (![items isKindOfClass:NSArray.class]) { reply(@[],@"network"); return; }
        NSMutableArray *results = [NSMutableArray array];
        for (NSDictionary *item in items) {
            if (![item isKindOfClass:NSDictionary.class] || ![item[@"trackName"] isKindOfClass:NSString.class] ||
                ![item[@"artistName"] isKindOfClass:NSString.class]) continue;
            [results addObject:@{@"title":item[@"trackName"],@"artist":item[@"artistName"],
                @"album":item[@"collectionName"] ?: @"",@"url":item[@"trackViewUrl"] ?: @"",@"duration":item[@"trackTimeMillis"] ?: @0,@"buy":@([item[@"trackPrice"] doubleValue]>0)}];
        }
        reply(results,@"");
    }];
    [self.catalogTask resume];
}
- (void)openStore:(NSDictionary *)body {
    if ([body[@"term"] isKindOfClass:NSString.class]) {
        NSURLComponents *url = [NSURLComponents componentsWithString:@"https://bandcamp.com/search"];
        url.queryItems = @[[NSURLQueryItem queryItemWithName:@"q" value:body[@"term"]],
                           [NSURLQueryItem queryItemWithName:@"item_type" value:@"t"]];
        url.percentEncodedQuery = [url.percentEncodedQuery stringByReplacingOccurrencesOfString:@"+" withString:@"%2B"];
        [NSWorkspace.sharedWorkspace openURL:url.URL];
    } else if ([body[@"url"] isKindOfClass:NSString.class]) {
        NSURL *url = [NSURL URLWithString:body[@"url"]];
        if ([url.scheme isEqual:@"https"] && [@[@"music.apple.com",@"itunes.apple.com",@"www.deezer.com"] containsObject:url.host])
            [NSWorkspace.sharedWorkspace openURL:url];
    }
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (!message.frameInfo.isMainFrame || ![message.body isKindOfClass:NSDictionary.class]) return;
    NSDictionary *body = message.body;
    NSString *cmd = body[@"cmd"];
    if ([cmd isEqual:@"art"]) {
        NSString *key = body[@"key"];
        if (![key isKindOfClass:NSString.class] || key.length != 21) return;
        if (!self.coverQueue) {
            self.coverQueue = [NSOperationQueue new];
            self.coverQueue.maxConcurrentOperationCount = 3;
            self.coverQueue.qualityOfService = NSQualityOfServiceUserInitiated;
        }
        [self.coverQueue addOperationWithBlock:^{
            const char *encoded = read_cover(key.UTF8String);
            NSString *image = [NSString stringWithUTF8String:encoded];
            release_result(encoded);
            dispatch_async(dispatch_get_main_queue(), ^{
                [self.web callAsyncJavaScript:@"receive({key,image})"
                    arguments:@{@"key":key,@"image":image} inFrame:nil
                    inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
            });
        }];
    }
    else if ([cmd isEqual:@"discover"]) [self discover:body];
    else if ([cmd isEqual:@"saveDiscovery"] && [body[@"json"] isKindOfClass:NSString.class] && [body[@"json"] length]<1000000)
        [NSUserDefaults.standardUserDefaults setObject:body[@"json"] forKey:@"SearchState"];
    else if ([cmd isEqual:@"sourcePage"]) {
        long long page = [body[@"key"] longLongValue];
        if (page>0) [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:[NSString stringWithFormat:@"https://commons.wikimedia.org/?curid=%lld",page]]];
    }
    else if ([cmd isEqual:@"musicBrainz"]) [self musicBrainz:body];
    else if ([cmd isEqual:@"recordingLink"] || [cmd isEqual:@"recordingPage"]) [self openRecording:body];
    else if ([cmd isEqual:@"freeSearch"]) [self searchCommons:body];
    else if ([cmd isEqual:@"freeDownload"] || [cmd isEqual:@"commonsPage"]) [self commonsAction:body];
    else if ([cmd isEqual:@"downloadFolder"]) [self selectDownloadFolder];
    else if ([cmd isEqual:@"importCommons"]) return;
    else if ([cmd isEqual:@"jamendo"] && [body[@"term"] isKindOfClass:NSString.class]) {
        NSURLComponents *url = [NSURLComponents componentsWithString:@"https://www.jamendo.com/search"];
        url.queryItems = @[[NSURLQueryItem queryItemWithName:@"q" value:body[@"term"]]];
        url.percentEncodedQuery = [url.percentEncodedQuery stringByReplacingOccurrencesOfString:@"+" withString:@"%2B"];
        [NSWorkspace.sharedWorkspace openURL:url.URL];
    }
    else if ([cmd isEqual:@"catalog"]) [self searchCatalog:body];
    else if ([cmd isEqual:@"openStore"]) [self openStore:body];
    else if ([cmd isEqual:@"tray"]) self.status.visible = [body[@"visible"] boolValue];
    else if ([cmd isEqual:@"media"]) [self updateMedia:message.body];
    else if ([cmd isEqual:@"chooseFolders"]) [self chooseMusicFoldersOnly:YES];
    else if ([cmd isEqual:@"choose"]) [self choose:nil];
    else if ([cmd isEqual:@"lyrics"]) [self fetchLyrics:message.body];
    else if ([cmd isEqual:@"lyricsScreen"]) {
        BOOL open = [body[@"open"] boolValue];
        BOOL full = (self.window.styleMask & NSWindowStyleMaskFullScreen) != 0;
        if (!open) [self.lyricsTask cancel];
        if ((open && !full) || (!open && self.lyricsOwnsScreen && full)) [self.window toggleFullScreen:nil];
        self.lyricsOwnsScreen = open && !full;
    }
    else if ([cmd isEqual:@"fullscreen"]) [self.window toggleFullScreen:nil];
    else if (![cmd isEqual:@"import"] && ![cmd isEqual:@"addFolders"]) [self send:message.body];
}
- (void)webView:(WKWebView *)web runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))completion {
    if (!frame.isMainFrame) { completion(nil); return; }
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.prompt = @"Выбрать обложку";
    panel.allowedContentTypes = @[UTTypeJPEG, UTTypePNG, UTTypeWebP];
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result){
        completion(result == NSModalResponseOK ? panel.URLs : nil);
    }];
}
- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))handler {
    if (action.navigationType == WKNavigationTypeLinkActivated && action.sourceFrame.isMainFrame) {
        NSArray *links = @[@"https://github.com/ipazzxyz/spotifuck",
                           @"https://github.com/ipazzxyz/spotifuck/releases",
                           @"https://github.com/ipazzxyz/spotifuck/issues"];
        if ([links containsObject:action.request.URL.absoluteString]) {
            [NSWorkspace.sharedWorkspace openURL:action.request.URL];
        }
    }
    handler([action.request.URL isEqual:self.root] ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)navigation {
    NSString *saved = [NSUserDefaults.standardUserDefaults stringForKey:@"SearchState"] ?: @"{}";
    [self.web callAsyncJavaScript:@"restoreDiscovery(json)" arguments:@{@"json":saved}
        inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
    [self send:@{@"cmd":@"init"}];
    [self publishFolder];
    [self.timer invalidate];
    self.timer = [NSTimer scheduledTimerWithTimeInterval:0.2 repeats:YES block:^(NSTimer *__unused timer){
        [self send:@{@"cmd":@"tick"}];
    }];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)web { [web reload]; }
- (void)transport:(NSMenuItem *)item {
    [self send:@{@"cmd":item.representedObject}];
}
- (void)revealPlayer:(id)sender {
    [NSApp activateIgnoringOtherApps:YES];
    [self.window makeKeyAndOrderFront:nil];
}
- (void)bindCommand:(MPRemoteCommand *)command action:(NSString *)action {
    command.enabled = YES;
    __weak PlayerWindow *owner = self;
    [command addTargetWithHandler:^MPRemoteCommandHandlerStatus(MPRemoteCommandEvent *__unused event) {
        dispatch_async(dispatch_get_main_queue(), ^{ [owner send:@{@"cmd":action}]; });
        return MPRemoteCommandHandlerStatusSuccess;
    }];
}
- (void)setupMedia {
    self.status = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
    self.status.visible = NO;
    self.status.button.title = @"♫ Spotifuck";
    NSMenu *menu = [NSMenu new];
    self.trackItem = [menu addItemWithTitle:@"Spotifuck" action:@selector(revealPlayer:) keyEquivalent:@""];
    self.trackItem.target = self;
    [menu addItem:NSMenuItem.separatorItem];
    for (NSArray *pair in @[@[@"prev",@"Предыдущий трек"],@[@"toggle",@"Воспроизвести"],@[@"next",@"Следующий трек"],@[@"stop",@"Остановить"]]) {
        NSMenuItem *item = [menu addItemWithTitle:pair[1] action:@selector(transport:) keyEquivalent:@""];
        item.target = self;
        item.representedObject = pair[0];
        if ([pair[0] isEqual:@"toggle"]) self.toggleItem = item;
    }
    [menu addItem:NSMenuItem.separatorItem];
    [menu addItemWithTitle:@"Открыть Spotifuck" action:@selector(revealPlayer:) keyEquivalent:@""].target = self;
    [menu addItemWithTitle:@"Выйти" action:@selector(terminate:) keyEquivalent:@""].target = NSApp;
    self.status.menu = menu;
    MPRemoteCommandCenter *center = MPRemoteCommandCenter.sharedCommandCenter;
    [self bindCommand:center.togglePlayPauseCommand action:@"toggle"];
    [self bindCommand:center.playCommand action:@"resume"];
    [self bindCommand:center.pauseCommand action:@"pause"];
    [self bindCommand:center.stopCommand action:@"stop"];
    [self bindCommand:center.previousTrackCommand action:@"prev"];
    [self bindCommand:center.nextTrackCommand action:@"next"];
}
- (NSImage *)readMediaCover:(NSString *)key {
    if (!key.length) return nil;
    NSData *request = [NSJSONSerialization dataWithJSONObject:@{@"cmd":@"art", @"key":key} options:0 error:nil];
    NSString *json = [[NSString alloc] initWithData:request encoding:NSUTF8StringEncoding];
    const char *result = dispatch_player(json.UTF8String);
    if (!result) return nil;
    NSData *response = [NSData dataWithBytes:result length:strlen(result)];
    release_result(result);
    NSDictionary *art = [NSJSONSerialization JSONObjectWithData:response options:0 error:nil];
    if (![art[@"image"] isKindOfClass:NSString.class]) return nil;
    NSData *bytes = [[NSData alloc] initWithBase64EncodedString:art[@"image"] options:0];
    return bytes ? [[NSImage alloc] initWithData:bytes] : nil;
}
- (void)updateMediaCover:(NSString *)key {
    if ([self.mediaCoverKey isEqual:key]) return;
    self.mediaCoverKey = key;
    self.mediaCover = nil;
    self.status.button.image = nil;
    self.trackItem.image = nil;
    NSImage *image = [self readMediaCover:key];
    if (!image.isValid) return;
    self.mediaCover = [[MPMediaItemArtwork alloc] initWithBoundsSize:image.size requestHandler:^NSImage *(CGSize size){
        NSImage *copy = [image copy];
        if (size.width > 0 && size.height > 0) copy.size = size;
        return copy;
    }];
    NSImage *mini = [image copy];
    mini.size = NSMakeSize(18,18);
    self.status.button.imagePosition = NSImageLeft;
    self.status.button.image = mini;
    NSImage *menuImage = [image copy];
    menuImage.size = NSMakeSize(40,40);
    self.trackItem.image = menuImage;
}
- (void)updateMedia:(NSDictionary *)data {
    BOOL loaded = [data[@"loaded"] boolValue], playing = [data[@"playing"] boolValue];
    NSString *title = loaded ? data[@"title"] : @"Spotifuck";
    NSString *label = loaded ? [NSString stringWithFormat:@"%@ — %@", title, data[@"artist"]] : title;
    [self updateMediaCover:loaded && [data[@"art"] isKindOfClass:NSString.class] ? data[@"art"] : @""];
    self.trackItem.title = label;
    self.status.button.toolTip = label;
    self.status.button.title = self.mediaCover && playing ? title : [NSString stringWithFormat:@"%@ %@", playing ? @"▶" : loaded ? @"Ⅱ" : @"♫", title];
    self.status.button.cell.lineBreakMode = NSLineBreakByTruncatingTail;
    self.status.length = MIN(220, self.status.button.intrinsicContentSize.width + 12);
    self.toggleItem.title = playing ? @"Пауза" : @"Воспроизвести";
    MPNowPlayingInfoCenter *center = MPNowPlayingInfoCenter.defaultCenter;
    NSMutableDictionary *info = loaded ? [@{
        MPMediaItemPropertyTitle:title, MPMediaItemPropertyArtist:data[@"artist"],
        MPMediaItemPropertyAlbumTitle:data[@"album"], MPMediaItemPropertyPlaybackDuration:data[@"duration"],
        MPNowPlayingInfoPropertyElapsedPlaybackTime:data[@"position"],
        MPNowPlayingInfoPropertyPlaybackRate:playing ? @1 : @0
    } mutableCopy] : nil;
    if (self.mediaCover) info[MPMediaItemPropertyArtwork] = self.mediaCover;
    center.nowPlayingInfo = loaded ? info : nil;
    center.playbackState = playing ? MPNowPlayingPlaybackStatePlaying :
        loaded ? MPNowPlayingPlaybackStatePaused : MPNowPlayingPlaybackStateStopped;
}
- (void)applicationDidFinishLaunching:(NSNotification *)note {
    [self setupMedia];
    NSApp.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    NSMenu *bar = [NSMenu new];
    NSMenu *app = [NSMenu new];
    [[bar addItemWithTitle:@"" action:nil keyEquivalent:@""] setSubmenu:app];
    [app addItemWithTitle:@"Настройки…" action:@selector(showSettings:) keyEquivalent:@","].target = self;
    [app addItem:NSMenuItem.separatorItem];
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
    [help addItemWithTitle:@"Справка Spotifuck" action:@selector(showHelp:) keyEquivalent:@""].target = self;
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
    self.web.UIDelegate = self;
    self.web.underPageBackgroundColor = NSColor.blackColor;
    self.window.contentView = self.web;
    [self.web loadFileURL:self.root allowingReadAccessToURL:self.root.URLByDeletingLastPathComponent];
    [self.window makeKeyAndOrderFront:nil];
    [self alignWindowButtons];
    [NSApp activateIgnoringOtherApps:YES];
}
- (void)applicationWillTerminate:(NSNotification *)note { [self send:@{@"cmd":@"flushStats"}]; }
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
