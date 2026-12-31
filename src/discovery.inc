// Request catalog metadata only. Never pass preview URLs to the web view.
- (void)discover:(NSDictionary *)body {
    NSString *kind = body[@"kind"], *term = body[@"term"];
    NSNumber *token = body[@"token"];
    if (![kind isKindOfClass:NSString.class] || ![term isKindOfClass:NSString.class] ||
        !term.length || ![token isKindOfClass:NSNumber.class]) return;
    NSString *endpoint = @"https://api.deezer.com/";
    NSDictionary *params = @{@"limit":@"18"};
    if ([kind isEqual:@"songs"] || [kind isEqual:@"artist"]) {
        endpoint = [endpoint stringByAppendingString:[kind isEqual:@"songs"] ? @"search" : @"search/artist"];
        params = @{@"q":term,@"limit":[kind isEqual:@"songs"] ? @"18" : @"5"};
    } else {
        if (term.longLongValue<=0 || ![term isEqual:@(term.longLongValue).stringValue]) return;
        if ([kind isEqual:@"album"]) endpoint = [endpoint stringByAppendingFormat:@"album/%@",term];
        else if ([kind isEqual:@"top"] || [kind isEqual:@"albums"]) {
            endpoint = [endpoint stringByAppendingFormat:@"artist/%@/%@",term,kind];
            params = @{@"limit":[kind isEqual:@"albums"] ? @"100" : @"10"};
        } else return;
    }
    if (!self.discoveryTasks) self.discoveryTasks = [NSMutableDictionary dictionary];
    [self.discoveryTasks[kind] cancel];
    self.discoveryTasks[kind] = [self readCatalog:endpoint params:params completion:^(NSDictionary *response){
        BOOL album = [kind isEqual:@"album"];
        NSDictionary *collection = album ? response[@"tracks"] : response;
        NSArray *rows = [collection isKindOfClass:NSDictionary.class] ? collection[@"data"] : nil;
        NSMutableArray *results = [NSMutableArray array];
        BOOL failed = ![rows isKindOfClass:NSArray.class];
        for (NSDictionary *row in failed ? @[] : rows) {
            if (![row isKindOfClass:NSDictionary.class]) continue;
            NSDictionary *artist = [kind isEqual:@"artist"] ? row : row[@"artist"];
            NSDictionary *release = album ? response : [kind isEqual:@"albums"] ? row : row[@"album"];
            if (![artist isKindOfClass:NSDictionary.class]) artist = @{};
            if (![release isKindOfClass:NSDictionary.class]) release = @{};
            [results addObject:@{
                @"artist":artist[@"name"] ?: @"", @"artistID":artist[@"id"] ?: @0,
                @"photo":artist[@"picture_medium"] ?: @"", @"album":release[@"title"] ?: @"",
                @"albumID":release[@"id"] ?: @0, @"cover":release[@"cover_medium"] ?: @"",
                @"year":release[@"release_date"] ?: @"", @"title":row[@"title"] ?: @"",
                @"duration":@([row[@"duration"] integerValue]*1000), @"link":row[@"link"] ?: @""
            }];
        }
        [self.web callAsyncJavaScript:@"receiveDiscovery(token,kind,items,failed)"
            arguments:@{@"token":token,@"kind":kind,@"items":results,@"failed":@(failed)}
            inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
    }];
}
