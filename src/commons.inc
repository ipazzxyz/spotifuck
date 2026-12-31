// Included in PlayerWindow. Keep remote URLs out of commands from WebKit.
- (NSURL *)musicDirectory {
    NSURL *custom = [NSUserDefaults.standardUserDefaults URLForKey:@"DownloadFolder"];
    NSURL *music = [NSFileManager.defaultManager URLsForDirectory:NSMusicDirectory inDomains:NSUserDomainMask].firstObject;
    return custom ?: [music URLByAppendingPathComponent:@"Spotifuck" isDirectory:YES];
}
- (void)publishFolder {
    [self.web callAsyncJavaScript:@"setDownloadFolder(path)" arguments:@{@"path":self.musicDirectory.path}
        inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}
- (void)selectDownloadFolder {
    NSOpenPanel *panel = NSOpenPanel.openPanel;
    panel.canChooseDirectories = YES;
    panel.canChooseFiles = NO;
    panel.canCreateDirectories = YES;
    panel.prompt = @"Выбрать";
    panel.message = @"Папка для скачанных записей";
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result){
        if (result != NSModalResponseOK) return;
        [NSUserDefaults.standardUserDefaults setURL:panel.URL forKey:@"DownloadFolder"];
        [self publishFolder];
    }];
}
- (NSMutableURLRequest *)commonsRequest:(NSURL *)url {
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
    [request setValue:@"Spotifuck/0.1 (https://github.com/ipazzxyz/spotifuck)" forHTTPHeaderField:@"User-Agent"];
    request.timeoutInterval = 20;
    return request;
}
- (NSURLSessionDataTask *)readCatalog:(NSString *)endpoint params:(NSDictionary *)params completion:(void (^)(NSDictionary *))completion {
    NSURLComponents *url = [NSURLComponents componentsWithString:endpoint];
    NSMutableArray *items = [NSMutableArray array];
    for (NSString *key in params) [items addObject:[NSURLQueryItem queryItemWithName:key value:params[key]]];
    url.queryItems = items;
    url.percentEncodedQuery = [url.percentEncodedQuery stringByReplacingOccurrencesOfString:@"+" withString:@"%2B"];
    NSURLSessionDataTask *task = [NSURLSession.sharedSession dataTaskWithRequest:[self commonsRequest:url.URL]
        completionHandler:^(NSData *data, NSURLResponse *response, NSError *error){
            if (error.code == NSURLErrorCancelled) return;
            id json = !error && [(NSHTTPURLResponse *)response statusCode]==200 && data.length && data.length<5000000
                ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
            dispatch_async(dispatch_get_main_queue(), ^{
                completion([json isKindOfClass:NSDictionary.class] ? json : nil);
            });
        }];
    [task resume];
    return task;
}
- (void)searchCommons:(NSDictionary *)body {
    NSNumber *token = body[@"token"];
    NSString *term = body[@"term"];
    if (![token isKindOfClass:NSNumber.class] || ![term isKindOfClass:NSString.class] || !term.length) return;
    [self.commonsTask cancel];
    self.commonsToken = token;
    self.commonsItems = @{};
    void (^finish)(NSDictionary *) = ^(NSDictionary *matches){
        if (![token isEqual:self.commonsToken]) return;
        self.commonsItems = matches ?: @{};
        [self.web callAsyncJavaScript:@"receiveFree(token,items,failed)"
            arguments:@{@"token":token,@"items":self.commonsItems.allValues,@"failed":@(matches==nil)}
            inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
    };
    self.commonsTask = [self readCatalog:@"https://api.openverse.org/v1/audio/"
        params:@{@"q":term,@"license":@"cc0",@"source":@"wikimedia_audio",@"page_size":@"20"}
        completion:^(NSDictionary *index){
            if (![token isEqual:self.commonsToken]) return;
            if (![index[@"results"] isKindOfClass:NSArray.class]) { finish(nil); return; }
            NSDictionary *formats = @{@"ogg":@"ogg",@"oga":@"ogg",@"mp3":@"mp3",@"flac":@"flac",@"wav":@"wav"};
            NSMutableDictionary *byID = [NSMutableDictionary dictionary];
            for (NSDictionary *row in index[@"results"]) {
                if (![row isKindOfClass:NSDictionary.class] || ![row[@"license"] isEqual:@"cc0"] ||
                    ![row[@"source"] isEqual:@"wikimedia_audio"] || ![row[@"foreign_landing_url"] isKindOfClass:NSString.class] ||
                    ![row[@"url"] isKindOfClass:NSString.class] || ![row[@"title"] isKindOfClass:NSString.class]) continue;
                NSURLComponents *link = [NSURLComponents componentsWithString:row[@"foreign_landing_url"]];
                if (![link.host isEqual:@"commons.wikimedia.org"] || !formats[[NSURL URLWithString:row[@"url"]].pathExtension.lowercaseString ?: @""]) continue;
                for (NSURLQueryItem *part in link.queryItems) {
                    if ([part.name isEqual:@"curid"] && part.value.longLongValue>0 &&
                        [part.value isEqual:@(part.value.longLongValue).stringValue]) byID[part.value]=row;
                }
            }
            if (!byID.count) { finish(@{}); return; }
            self.commonsTask = [self readCatalog:@"https://commons.wikimedia.org/w/api.php"
                params:@{@"action":@"query",@"format":@"json",@"formatversion":@"2",@"prop":@"imageinfo",
                    @"pageids":[byID.allKeys componentsJoinedByString:@"|"],@"iiprop":@"url|size|extmetadata",
                    @"iiextmetadatafilter":@"LicenseShortName|Restrictions"}
                completion:^(NSDictionary *result){
                    NSDictionary *query = result[@"query"];
                    if (![query isKindOfClass:NSDictionary.class] || ![query[@"pages"] isKindOfClass:NSArray.class]) {finish(nil);return;}
                    NSMutableDictionary *found = [NSMutableDictionary dictionary];
                    for (NSDictionary *page in query[@"pages"]) {
                        if (![page isKindOfClass:NSDictionary.class] || ![page[@"imageinfo"] isKindOfClass:NSArray.class]) continue;
                        NSString *key = [page[@"pageid"] description];
                        NSDictionary *row = byID[key];
                        NSDictionary *file = [page[@"imageinfo"] firstObject];
                        if (!row || ![file isKindOfClass:NSDictionary.class] || ![file[@"url"] isKindOfClass:NSString.class]) continue;
                        NSDictionary *meta = file[@"extmetadata"];
                        if (![meta isKindOfClass:NSDictionary.class]) continue;
                        NSDictionary *license = meta[@"LicenseShortName"], *restrictions = meta[@"Restrictions"];
                        if (![license isKindOfClass:NSDictionary.class] || ![restrictions isKindOfClass:NSDictionary.class] ||
                            ![license[@"value"] isEqual:@"CC0"] || ![restrictions[@"value"] isEqual:@""]) continue;
                        NSURL *url = [NSURL URLWithString:file[@"url"]];
                        NSNumber *size = file[@"size"];
                        if (![url.scheme isEqual:@"https"] || ![url.host isEqual:@"upload.wikimedia.org"] ||
                            ![url.path hasPrefix:@"/wikipedia/commons/"] || ![url.path isEqual:[NSURL URLWithString:row[@"url"]].path] ||
                            ![size isKindOfClass:NSNumber.class] || size.longLongValue<=0 || size.longLongValue>200000000) continue;
                        found[key]=@{@"id":key,@"title":row[@"title"],@"artist":[row[@"creator"] isKindOfClass:NSString.class]?row[@"creator"]:@"",
                            @"format":formats[url.pathExtension.lowercaseString],@"size":size,@"url":url.absoluteString};
                    }
                    finish(found);
                }];
        }];
}
- (void)commonsAction:(NSDictionary *)body {
    NSString *key = body[@"key"];
    NSDictionary *item = self.commonsItems[key];
    if (!item) return;
    if ([body[@"cmd"] isEqual:@"commonsPage"]) {
        [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:[@"https://commons.wikimedia.org/?curid=" stringByAppendingString:key]]];
        return;
    }
    if (self.musicTask) return;
    NSURL *folder = self.musicDirectory.URLByResolvingSymlinksInPath;
    NSString *filename = [NSString stringWithFormat:@"Commons-%@.%@", key, item[@"format"]];
    NSURL *dest = [folder URLByAppendingPathComponent:filename];
    NSURL *url = [NSURL URLWithString:item[@"url"]];
    self.musicTask = [NSURLSession.sharedSession downloadTaskWithRequest:[self commonsRequest:url]
        completionHandler:^(NSURL *location, NSURLResponse *response, NSError *error){
            NSFileManager *fm = NSFileManager.defaultManager;
            NSURL *stage = [folder URLByAppendingPathComponent:[NSString stringWithFormat:@".%@.%@", NSUUID.UUID.UUIDString,item[@"format"]]];
            BOOL ok = !error && [(NSHTTPURLResponse *)response statusCode]==200 && [response.URL.host isEqual:url.host] &&
                [response.URL.scheme isEqual:@"https"] && [response.URL.path isEqual:url.path] &&
                [[fm attributesOfItemAtPath:location.path error:nil] fileSize]==[item[@"size"] unsignedLongLongValue] &&
                [fm createDirectoryAtURL:folder withIntermediateDirectories:YES attributes:nil error:nil] &&
                [fm moveItemAtURL:location toURL:stage error:nil];
            dispatch_async(dispatch_get_main_queue(), ^{
                self.musicTask = nil;
                if (ok) {
                    [self send:@{@"cmd":@"importCommons",@"stage":stage.path,@"path":dest.path,@"item":item}];
                    [fm removeItemAtURL:stage error:nil];
                } else {
                    [self.web evaluateJavaScript:@"finishFree('Не удалось скачать запись. Проверьте сеть и папку загрузок.')" completionHandler:nil];
                }
            });
        }];
    [self.musicTask resume];
}
