// One MusicBrainz request at a time, with at least one second between starts.
- (void)musicBrainz:(NSDictionary *)body {
    NSNumber *token = body[@"token"];
    NSString *term = body[@"term"], *recording = body[@"recording"] ?: @"";
    if (![token isKindOfClass:NSNumber.class] || ![recording isKindOfClass:NSString.class]) return;
    BOOL lookup = recording.length > 0;
    if (lookup && ![[NSUUID alloc] initWithUUIDString:recording]) return;
    if (!lookup && (![term isKindOfClass:NSString.class] || !term.length)) return;
    if (!lookup) {
        self.mbLinks = [NSMutableDictionary dictionary];
        [self.mbTask cancel];
    }
    NSUInteger generation = ++self.mbGeneration;
    NSTimeInterval wait = MAX(0, self.mbLastStart + 1.6 - NSProcessInfo.processInfo.systemUptime);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(wait*NSEC_PER_SEC)),dispatch_get_main_queue(),^{
        if (generation != self.mbGeneration) return;
        self.mbLastStart = NSProcessInfo.processInfo.systemUptime;
        NSURLComponents *url = [NSURLComponents componentsWithString:@"https://musicbrainz.org/ws/2/recording"];
        NSMutableArray *params = [NSMutableArray arrayWithObject:[NSURLQueryItem queryItemWithName:@"fmt" value:@"json"]];
        if (lookup) {
            url.path = [url.path stringByAppendingPathComponent:recording];
            [params insertObject:[NSURLQueryItem queryItemWithName:@"inc" value:@"url-rels"] atIndex:body[@"retry"] ? 1 : 0];
        } else {
            NSMutableArray *clauses = [NSMutableArray array];
            for (NSString *word in [term componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]) {
                NSString *safe = [[word stringByReplacingOccurrencesOfString:@"\\" withString:@""] stringByReplacingOccurrencesOfString:@"\"" withString:@""];
                if (safe.length && ![safe isEqual:@"-"]) [clauses addObject:[NSString stringWithFormat:@"(recording:\"%@\" OR artist:\"%@\")",safe,safe]];
            }
            NSString *query = body[@"retry"] || !clauses.count ? term : [clauses componentsJoinedByString:@" AND "];
            [params insertObject:[NSURLQueryItem queryItemWithName:@"query" value:query] atIndex:0];
            [params addObject:[NSURLQueryItem queryItemWithName:@"limit" value:@"10"]];
        }
        url.queryItems = params;
        url.percentEncodedQuery = [url.percentEncodedQuery stringByReplacingOccurrencesOfString:@"+" withString:@"%2B"];
        NSMutableURLRequest *request = [self commonsRequest:url.URL];
        [request setValue:@"Spotifuck/0.1.0 ( https://github.com/ipazzxyz/spotifuck )" forHTTPHeaderField:@"User-Agent"];
        self.mbTask = [NSURLSession.sharedSession dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *response, NSError *error){
            if ([(NSHTTPURLResponse *)response statusCode]==503 && !body[@"retry"]) {
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW,3*NSEC_PER_SEC),dispatch_get_main_queue(),^{
                    if (generation!=self.mbGeneration) return;
                    NSMutableDictionary *retry = body.mutableCopy;
                    retry[@"retry"]=@YES;
                    [self musicBrainz:retry];
                });
                return;
            }
            id json = !error && [(NSHTTPURLResponse *)response statusCode]==200 && data.length && data.length<5000000
                ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
            NSArray *rows = [json isKindOfClass:NSDictionary.class] ? [json objectForKey:lookup?@"relations":@"recordings"] : nil;
            BOOL failed = ![rows isKindOfClass:NSArray.class];
            NSMutableArray *items = [NSMutableArray array];
            NSURL *external = nil;
            for (NSDictionary *row in failed?@[]:rows) {
                if (![row isKindOfClass:NSDictionary.class]) continue;
                if (lookup) {
                    NSDictionary *link = row[@"url"];
                    if (![row[@"type-id"] isEqual:@"45d0cbc5-d65b-4e77-bdfd-8a75207cb5c5"] ||
                        [row[@"ended"] isEqual:@YES] || ![link isKindOfClass:NSDictionary.class] ||
                        ![link[@"resource"] isKindOfClass:NSString.class]) continue;
                    NSURL *target = [NSURL URLWithString:link[@"resource"]];
                    if ([target.scheme isEqual:@"https"] && target.host.length && !target.user && !target.password && !target.port) {
                        external = target;
                        [items addObject:target.host];
                        break;
                    }
                } else {
                    if (![row[@"id"] isKindOfClass:NSString.class] || ![[NSUUID alloc] initWithUUIDString:row[@"id"]] ||
                        ![row[@"title"] isKindOfClass:NSString.class]) continue;
                    NSMutableString *artist = [NSMutableString string];
                    if ([row[@"artist-credit"] isKindOfClass:NSArray.class]) {
                        for (NSDictionary *credit in row[@"artist-credit"]) {
                            if (![credit isKindOfClass:NSDictionary.class]) continue;
                            if ([credit[@"name"] isKindOfClass:NSString.class]) [artist appendString:credit[@"name"]];
                            if ([credit[@"joinphrase"] isKindOfClass:NSString.class]) [artist appendString:credit[@"joinphrase"]];
                        }
                    }
                    NSDictionary *release = [row[@"releases"] isKindOfClass:NSArray.class] ? [row[@"releases"] firstObject] : nil;
                    NSString *album = [release isKindOfClass:NSDictionary.class] && [release[@"title"] isKindOfClass:NSString.class] ? release[@"title"] : @"";
                    [items addObject:@{@"id":row[@"id"],@"title":row[@"title"],@"artist":artist,@"album":album,
                        @"duration":row[@"length"] ?: @0,@"version":row[@"disambiguation"] ?: @""}];
                }
            }
            dispatch_async(dispatch_get_main_queue(), ^{
                if (generation != self.mbGeneration) return;
                if (external) self.mbLinks[recording] = external;
                [self.web callAsyncJavaScript:@"receiveMB(token,recording,items,failed)"
                    arguments:@{@"token":token,@"recording":recording,@"items":items,@"failed":@(failed)}
                    inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
            });
        }];
        [self.mbTask resume];
    });
}
- (void)openRecording:(NSDictionary *)body {
    NSString *key = body[@"recording"];
    if (![key isKindOfClass:NSString.class] || ![[NSUUID alloc] initWithUUIDString:key]) return;
    NSURL *url = [body[@"cmd"] isEqual:@"recordingLink"] ? self.mbLinks[key] :
        [NSURL URLWithString:[@"https://musicbrainz.org/recording/" stringByAppendingString:key]];
    if (url) [NSWorkspace.sharedWorkspace openURL:url];
}
