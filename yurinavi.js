/** @type {import('./_yurt_.js')} */

/** 百合ナビ授权漫画区，目录、正文与公开评论均取自本站。 */
class Yurinavi extends ComicSource {
    name = "百合ナビ";
    key = "yurinavi";
    version = "1.0.0";
    minAppVersion = "1.6.3";
    url = "https://raw.githubusercontent.com/yybwx/yurt-config/main/yurinavi.js";

    base = "https://yurinavi.com";
    _catalog = null;
    _postIds = {};
    _commentCache = null;

    /** 本站正文与封面所需的请求头。 */
    headers() {
        return {"user-agent": "Mozilla/5.0", "accept-language": "ja,en;q=0.8", referer: this.base + "/"};
    }

    /** 仅接受本站路径作为作品和章节 ID。 */
    path(url) {
        const match = /^(?:https?:\/\/(?:www\.)?yurinavi\.com)?\/([^?#]*)/.exec(url || "");
        const path = match?.[1].replace(/\/+$/, "");
        return path && !path.split("/").includes("..") && !path.includes("//") ? path : null;
    }

    /** 获取网页或公开 REST 接口。 */
    async request(path) {
        const res = await Network.get(this.base + path, this.headers());
        if (res.status !== 200) throw `百合ナビ请求失败 (${res.status})`;
        return res;
    }

    /** 解析固定漫画目录，保留网站的连载结束/休刊合并状态。 */
    parseCatalog(html) {
        const doc = new HtmlDocument(html);
        try {
            const root = doc.querySelector(".entry-content");
            if (!root) throw "未找到本站漫画目录";
            let status = "ongoing";
            const comics = [];
            for (const node of root.children) {
                if (node.localName === "h3") {
                    status = /終了|休止/.test(node.text) ? "archived" : "ongoing";
                    continue;
                }
                const title = node.querySelector("span.futo")?.text.trim();
                const link = node.querySelector("a[href]");
                const cover = link?.querySelector("img")?.attributes.src;
                const id = this.path(link?.attributes.href);
                if (!title || !id || !cover || id === "original-yuri") continue;
                const author = node.querySelector("span")?.text.trim() || "";
                comics.push({id, title, subTitle: author, cover, tags: ["百合", status === "ongoing" ? "连载中" : "连载结束/休刊"], status});
            }
            if (!comics.length) throw "漫画目录为空，网站结构可能已变化";
            return comics;
        } finally {
            doc.dispose();
        }
    }

    /** 原创漫画区规模较小，复用目录进行分类和原文标题/作者搜索。 */
    async catalog() {
        if (!this._catalog || Date.now() - this._catalog.time > 60000) {
            const items = this.parseCatalog((await this.request("/original-yuri/")).body);
            this._catalog = {time: Date.now(), items};
        }
        return this._catalog.items;
    }

    /** 将筛选结果分页，界面使用中文分类名。 */
    async list(status, keyword, page = 1) {
        let items = await this.catalog();
        if (status && status !== "all") items = items.filter((c) => c.status === status);
        if (keyword && keyword.trim() !== "百合") {
            const text = keyword.trim().toLowerCase();
            items = items.filter((c) => (c.title + " " + c.subTitle).toLowerCase().includes(text));
        }
        return {comics: items.slice((page - 1) * 24, page * 24).map((c) => new Comic(c)), maxPage: Math.max(1, Math.ceil(items.length / 24))};
    }

    explore = [
        {title: "百合漫画", type: "multiPageComicList", load: async (page) => this.list("all", "", page)},
        {title: "连载中", type: "multiPageComicList", load: async (page) => this.list("ongoing", "", page)},
    ];

    category = {
        title: "百合ナビ",
        parts: [{name: "百合漫画", type: "fixed", categories: [
            {label: "全部", target: {page: "category", attributes: {category: "all"}}},
            {label: "连载中", target: {page: "category", attributes: {category: "ongoing"}}},
            {label: "连载结束/休刊", target: {page: "category", attributes: {category: "archived"}}},
        ]}],
        enableRankingPage: false,
    };

    categoryComics = {load: async (category, param, options, page) => this.list(category, "", page)};

    search = {
        load: async (keyword, options, page) => this.list("all", keyword, page),
        enableTagsSuggestions: false,
    };

    /** 从网页取得 WordPress 文章 ID，供作品与章节评论使用。 */
    rememberPostId(doc, path) {
        const shortlink = doc.querySelector('link[rel="shortlink"]')?.attributes.href || "";
        const id = /[?&]p=(\d+)/.exec(shortlink)?.[1]
            || /(?:postid-|page-id-)(\d+)/.exec(doc.querySelector("body")?.attributes.class || "")?.[1];
        if (id) this._postIds[path] = id;
        return id;
    }

    /** 读取目录或章节页，确保 HTML 句柄由调用方释放。 */
    async document(path) {
        if (this.path("/" + path) !== path) throw "无效的作品或章节 ID";
        const doc = new HtmlDocument((await this.request("/" + path + "/")).body);
        this.rememberPostId(doc, path);
        return doc;
    }

    /** 整理目录，包括旧版数字目录与短篇合集，排除相关文章。 */
    parseChapters(root, comicId) {
        const entries = new Map();
        for (const node of root.children) {
            if (/^h[234]$/.test(node.localName) && /作品紹介|関連作品|キャラクター紹介|更新履歴|コミックス/.test(node.text)) break;
            if (node.classNames.includes("crp_related")) continue;
            const links = node.localName === "a" ? [node] : node.querySelectorAll("a[href]");
            for (const link of links) {
                const path = this.path(link.attributes.href);
                if (!path || path === comicId || !/^\d{4}\/\d{2}\/\d{2}\//.test(path)) continue;
                let text = link.text.trim();
                // 部分旧页面的链接跨越段落和 div，HTML 解析器会拆出空锚点。
                if (!text) text = link.nextElementSibling?.text.trim() || link.parent?.nextElementSibling?.text.trim() || "";
                const collectionTitle = /「([^」]+)」/.exec(node.text)?.[1];
                const number = /第\s*[\d０-９.．]+\s*話/.exec(text)?.[0];
                const label = collectionTitle || number || (/^[\d０-９.．]+$/.test(text) ? text : "");
                const fallback = /-([\d.]+)\/?$/.exec(path)?.[1];
                const title = label || (fallback ? `第${fallback}話` : path.split("/").pop());
                if (!entries.has(path) || label) entries.set(path, title);
            }
        }
        // 发布日期比章号后缀可靠，前后篇和中途更名也能保持阅读顺序。
        return new Map([...entries].sort((a, b) => a[0].slice(0, 10) < b[0].slice(0, 10) ? -1 : a[0].slice(0, 10) > b[0].slice(0, 10) ? 1 : 0));
    }

    /** 仅提取正文大图，排除购书表格、外部推广及相关文章缩略图。 */
    parseImages(root) {
        const result = [];
        const seen = new Set();
        for (const img of root.querySelectorAll("img")) {
            let src = img.attributes["data-src"] || img.attributes["data-lazy-src"] || img.attributes.src || "";
            let skip = false;
            let parent = img.parent;
            while (parent && !parent.classNames.includes("entry-content")) {
                if (parent.localName === "table" || parent.classNames.some((c) => /^(crp_|adsbygoogle|sharedaddy)/.test(c))) skip = true;
                if (parent.localName === "a") {
                    const href = parent.attributes.href || "";
                    if (/\.(?:png|jpe?g|webp)(?:\?|$)/i.test(href)) src = href;
                    else skip = true;
                }
                parent = parent.parent;
            }
            const width = Number(img.attributes.width);
            const height = Number(img.attributes.height);
            if ((width > 0 && width < 350) || (height > 0 && height < 350)) skip = true;
            if (skip || !/^https?:\/\//.test(src) || seen.has(src)) continue;
            seen.add(src);
            result.push(src);
        }
        return result;
    }

    /** 取作品简介，不混入购书和角色介绍。 */
    description(root) {
        let reading = false;
        const parts = [];
        for (const node of root.children) {
            if (/^h[234]$/.test(node.localName)) {
                if (reading) break;
                reading = /作品紹介/.test(node.text);
            } else if (reading && node.localName === "p" && node.text.trim()) parts.push(node.text.trim());
        }
        return parts.join("\n");
    }

    /** 解析不区分大小写的分页响应头。 */
    header(res, name) {
        const key = Object.keys(res.headers || {}).find((k) => k.toLowerCase() === name);
        const value = key ? res.headers[key] : null;
        return Array.isArray(value) ? value[0] : value;
    }

    /** 读取公开评论并缓存整个讨论串，回复不会产生逐条查询。 */
    async comments(path, page = 1, replyTo = null) {
        let post = this._postIds[path];
        if (!post) {
            const doc = await this.document(path);
            doc.dispose();
            post = this._postIds[path];
        }
        if (!post) throw "未取得评论对应的文章 ID";
        if (!this._commentCache || this._commentCache.post !== post || Date.now() - this._commentCache.time > 60000) {
            const all = [];
            let pages = 1;
            for (let p = 1; p <= pages; p++) {
                const res = await this.request(`/wp-json/wp/v2/comments?post=${post}&per_page=100&page=${p}`);
                const data = JSON.parse(res.body);
                if (!Array.isArray(data)) throw "网站评论接口返回异常";
                all.push(...data);
                pages = Math.max(1, Number(this.header(res, "x-wp-totalpages")) || 1);
            }
            this._commentCache = {post, time: Date.now(), all};
        }
        const all = this._commentCache.all;
        const ids = new Set(all.map((c) => String(c.id)));
        const counts = {};
        for (const c of all) counts[c.parent] = (counts[c.parent] || 0) + 1;
        let entries = all.filter((c) => replyTo != null ? String(c.parent) === String(replyTo) : !c.parent || !ids.has(String(c.parent)));
        if (replyTo != null) entries = [...entries].reverse();
        return {
            comments: entries.slice((page - 1) * 20, page * 20).map((c) => new Comment({
                id: String(c.id),
                userName: c.author_name || "匿名",
                avatar: c.author_avatar_urls?.["96"] || c.author_avatar_urls?.["48"] || null,
                content: (c.content?.rendered || "").replace(/<p\b[^>]*>/gi, "").replace(/<\/p>\s*/gi, "<br>"),
                time: c.date_gmt ? c.date_gmt + "Z" : c.date,
                replyCount: counts[c.id] || 0,
            })),
            maxPage: Math.max(1, Math.ceil(entries.length / 20)),
        };
    }

    comic = {
        loadInfo: async (id) => {
            const meta = (await this.catalog()).find((c) => c.id === id);
            if (!meta) throw "该地址不在本站授权漫画目录中";
            const doc = await this.document(id);
            try {
                const root = doc.querySelector(".entry-content");
                if (!root) throw "未找到作品正文";
                const chapters = this.parseChapters(root, id);
                if (!chapters.size && this.parseImages(root).length) chapters.set(id, "本篇");
                if (!chapters.size) throw "该作品当前没有公开章节";
                const date = /最終更新日[^\d]*(\d{4}\/\d{1,2}\/\d{1,2})/.exec(root.text)?.[1];
                return {
                    title: meta.title,
                    subtitle: meta.subTitle,
                    cover: meta.cover,
                    description: this.description(root),
                    tags: {"作者": [meta.subTitle], "题材": ["百合"], "状态": [meta.status === "ongoing" ? "连载中" : "连载结束/休刊"]},
                    subId: this._postIds[id],
                    chapters,
                    updateTime: date || null,
                    url: this.base + "/" + id + "/",
                };
            } finally {
                doc.dispose();
            }
        },

        loadEp: async (comicId, epId) => {
            const doc = await this.document(epId || comicId);
            try {
                const root = doc.querySelector(".entry-content");
                const images = root ? this.parseImages(root) : [];
                if (!images.length) throw "该章节当前没有公开正文图片";
                return {images};
            } finally {
                doc.dispose();
            }
        },

        loadComments: async (comicId, subId, page, replyTo) => this.comments(comicId, page, replyTo),
        loadChapterComments: async (comicId, epId, page, replyTo) => this.comments(epId || comicId, page, replyTo),
        onImageLoad: () => ({headers: this.headers()}),
        onThumbnailLoad: () => ({headers: this.headers()}),

        onClickTag: (namespace, tag) => {
            const status = tag === "连载中" ? "ongoing" : tag === "连载结束/休刊" ? "archived" : "all";
            return namespace === "作者"
                ? {page: "search", attributes: {keyword: tag}}
                : {page: "category", attributes: {category: status}};
        },
        link: {
            domains: ["yurinavi.com"],
            linkToId: (url) => this.path(url),
        },
        enableTagsTranslate: false,
    };
}
