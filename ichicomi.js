/** @type {import('./_yurt_.js')} */

// 分类名称固定翻译，作品标题与搜索词保留原文。
const ICHICOMI_GENRES = [
    ["yuri", "百合", "百合"],
    ["romance", "恋爱", "恋愛"],
    ["school", "校园青春", "学園・青春"],
    ["romantic-comedy", "恋爱喜剧", "ラブコメ"],
    ["nichijo", "日常", "日常"],
    ["work", "职场", "お仕事"],
    ["comedy", "搞笑", "コメディ・ギャグ"],
    ["fantasy", "奇幻", "ファンタジー"],
    ["isekai", "异世界转生", "異世界・転生"],
    ["drama", "人情故事", "ヒューマンドラマ"],
    ["suspense", "悬疑", "サスペンス"],
    ["horror", "恐怖", "ホラー"],
    ["action", "动作战斗", "アクション・バトル"],
    ["history", "历史", "歴史・時代"],
    ["oneshot", "新人短篇", "新人・読切"],
    ["finished", "已完结", "完結"],
    ["original", "原创", "オリジナル"],
    ["media", "改编作品", "メディア化"],
    ["bl", "BL", "BL"],
    ["tl", "TL", "TL"],
];

// 官网 GigaViewer 的 baku 图片由 4×4 分块转置；边缘不足整块的像素保持原位。
const ICHICOMI_DESCRAMBLE = `
function modifyImage(image) {
    const width = Math.floor(image.width / 32) * 8;
    const height = Math.floor(image.height / 32) * 8;
    if (!width || !height) return image;
    const result = Image.empty(image.width, image.height);
    result.fillImageAt(0, 0, image);
    for (let i = 0; i < 16; i++) {
        const row = Math.floor(i / 4);
        const col = i % 4;
        result.fillImageRangeAt(row * width, col * height, image, col * width, row * height, width, height);
    }
    return result;
}`;

class Ichicomi extends ComicSource {
    name = "一迅プラス";
    key = "ichicomi";
    version = "1.0.0";
    minAppVersion = "1.6.0";
    url = "https://raw.githubusercontent.com/yybwx/yurt-config/main/ichicomi.js";

    base = "https://ichicomi.com";
    _listCache = null;
    _metadata = {};

    /** 网站请求头，同时用于正文和封面。 */
    headers() {
        return {
            "user-agent": "Mozilla/5.0",
            "accept-language": "ja,en;q=0.8",
            referer: this.base + "/",
        };
    }

    /** 获取公开网页或接口，保留站点返回的访问限制。 */
    async request(path) {
        const res = await Network.get(this.base + path, this.headers());
        if (res.status !== 200) throw `一迅プラス请求失败 (${res.status})`;
        return res;
    }

    /** 根据固定题材名称找到分类，包括中文标签搜索。 */
    genre(tag) {
        return ICHICOMI_GENRES.find((g) => g.includes((tag || "").replace(/_/g, "-")));
    }

    /** 翻译固定题材，未知标签保留原文。 */
    translateGenre(tag) {
        return this.genre(tag)?.[1] || tag;
    }

    /** 从封面地址取得作品 ID，避免将章节 ID 当成作品 ID。 */
    seriesId(cover) {
        const decoded = decodeURIComponent(cover);
        return /\/series-(?:thumbnail|sub-thumbnail[^\/]*)\/(\d+)-/.exec(decoded)?.[1] || null;
    }

    /** 解析分类卡片和搜索结果，使用未损失精度的字符串 ID。 */
    parseList(html) {
        const doc = new HtmlDocument(html);
        try {
            const result = [];
            const seen = new Set();
            const roots = doc.querySelectorAll('[class*="Series_series__"], [class*="SearchResultItem_li__"]');
            for (const root of roots) {
                const img = root.querySelector("img");
                const cover = img?.attributes.src || "";
                const id = this.seriesId(cover);
                if (!id || seen.has(id)) continue;
                const title = (root.querySelector('[class*="Series_title__"], [class*="SearchResultItem_series_title__"]')?.text || img?.attributes.alt || "").trim();
                if (!title) continue;
                const author = (root.querySelector('[class*="Series_author__"], [class*="SearchResultItem_author__"]')?.text || "").trim();
                const tags = root.querySelectorAll('[class*="Series_genre__"]').map((e) => e.text.trim());
                let section = "";
                // 状态分区由标题后的兄弟元素承载，不依赖标题的显示语言。
                let sibling = root.parent;
                if (sibling) {
                    sibling = sibling.previousElementSibling;
                    while (sibling && !["ongoing", "oneshot", "finished"].includes(sibling.id)) {
                        sibling = sibling.previousElementSibling;
                    }
                    section = sibling?.id || "";
                }
                const likes = Number((root.querySelector('[class*="Series_likes__"]')?.text || "").replace(/\D/g, "")) || 0;
                const entry = {id, title, subTitle: author, cover, tags: tags.map((t) => this.translateGenre(t)), section, likes};
                this._metadata[id] = entry;
                result.push(entry);
                seen.add(id);
            }
            return result;
        } finally {
            doc.dispose();
        }
    }

    /** 同一列表翻页时复用短期缓存，避免重复下载整页目录。 */
    async list(path, options = [], page = 1) {
        if (!this._listCache || this._listCache.path !== path || Date.now() - this._listCache.time > 60000) {
            const items = this.parseList((await this.request("/" + path)).body);
            this._listCache = {path, time: Date.now(), items};
        }
        let items = this._listCache.items;
        const genreId = /^genres\/([^?]+)/.exec(path)?.[1];
        if (genreId && !["finished", "oneshot", "original", "media"].includes(genreId)) {
            const genreLabel = this.genre(genreId)?.[1];
            if (genreLabel) items = items.filter((e) => e.tags.includes(genreLabel));
        }
        if (options[0] && options[0] !== "all") items = items.filter((e) => e.section === options[0]);
        if (options[1] && options[1] !== "any") {
            const label = this.genre(options[1])?.[1];
            items = items.filter((e) => e.tags.includes(label));
        }
        if (options[2] === "likes") items = [...items].sort((a, b) => b.likes - a.likes);
        return {comics: items.slice((page - 1) * 24, page * 24).map((e) => new Comic(e)), maxPage: Math.max(1, Math.ceil(items.length / 24))};
    }

    explore = [
        {title: "百合漫画", type: "multiPageComicList", load: async (page) => this.list("genres/yuri", [], page)},
        {title: "百合姬", type: "multiPageComicList", load: async (page) => this.list("series/yurihime", [], page)},
    ];

    category = {
        title: "一迅プラス",
        parts: [
            {name: "题材", type: "fixed", categories: ICHICOMI_GENRES.map(([id, label]) => ({
                label, target: {page: "category", attributes: {category: "genres/" + id}},
            }))},
            {name: "杂志", type: "fixed", categories: [
                {label: "百合姬", target: {page: "category", attributes: {category: "series/yurihime"}}},
                {label: "全部作品", target: {page: "category", attributes: {category: "series"}}},
            ]},
        ],
        enableRankingPage: false,
    };

    categoryComics = {
        load: async (category, param, options, page) => this.list(category, options, page),
        optionList: [
            {label: "状态", options: ["all-全部", "ongoing-连载中", "oneshot-短篇与试读", "finished-已完结"]},
            {label: "附加题材", options: ["any-不限", ...ICHICOMI_GENRES
                .filter(([id]) => !["finished", "oneshot", "original", "media"].includes(id))
                .map(([id, label]) => `${id.replace(/-/g, "_")}-${label}`)]},
            {label: "排序", options: ["site-网站顺序", "likes-点赞数"]},
        ],
    };

    search = {
        load: async (keyword, options, page) => {
            const tag = this.genre(keyword.trim());
            return this.list(tag ? "genres/" + tag[0] : "search?q=" + encodeURIComponent(keyword), [], page);
        },
        enableTagsSuggestions: false,
    };

    /** 取得完整目录，依照网站给定的分页大小遍历所有页。 */
    async episodes(id) {
        if (!/^\d+$/.test(id)) throw "无效的作品 ID";
        const query = `type=episode&aggregate_id=${id}`;
        const info = JSON.parse((await this.request("/api/viewer/readable_product_pagination_information?" + query)).body);
        if (info.type && info.type !== "number") throw "网站目录分组方式已变化，请更新漫画源";
        const size = Number(info.per_page);
        const total = Number(info.readable_products_count);
        if (!Number.isInteger(size) || size < 1 || !Number.isInteger(total) || total < 0) throw "网站目录信息无效";
        const entries = [];
        for (let offset = 0; offset < total; offset += size) {
            const data = JSON.parse((await this.request(`/api/viewer/pagination_readable_products?${query}&offset=${offset}&limit=${size}&sort_order=asc`)).body);
            if (!Array.isArray(data) || !data.length) throw "网站目录未加载完整，请重试";
            entries.push(...data);
        }
        if (new Set(entries.map((e) => e.readable_product_id)).size < total) throw "网站目录未加载完整，请重试";
        return entries;
    }

    /** 解析阅读页附带的作品信息及当前可读图片。 */
    async episode(id) {
        if (!/^\d+$/.test(id)) throw "无效的章节 ID";
        const doc = new HtmlDocument((await this.request("/episode/" + id)).body);
        try {
            const raw = doc.querySelector("#episode-json")?.attributes["data-value"];
            if (!raw) throw "未取得章节信息，网站可能需要验证或已更新";
            const product = JSON.parse(raw).readableProduct;
            if (!product?.series?.id) throw "网站章节信息无效";
            return {
                product,
                title: doc.querySelector(".series-header-title")?.text.trim() || product.series.title,
                author: doc.querySelector(".series-header-author")?.text.trim() || "",
                description: doc.querySelector(".series-header-description")?.text.trim() || "",
            };
        } finally {
            doc.dispose();
        }
    }

    comic = {
        loadInfo: async (id) => {
            const entries = await this.episodes(id);
            if (!entries.length) throw "该作品暂无可用章节";
            const first = entries.find((e) => e.purchase_info?.can_read) || entries[0];
            const detail = await this.episode(String(first.readable_product_id));
            if (String(detail.product.series.id) !== id) throw "网站返回了其他作品的章节";
            const chapters = new Map();
            for (const e of entries) {
                const canRead = e.purchase_info?.can_read || e.can_read_trial;
                chapters.set(String(e.readable_product_id), (canRead ? "" : "🔒 ") + e.title);
            }
            const meta = this._metadata[id];
            return {
                title: detail.title,
                subtitle: detail.author,
                cover: detail.product.series.thumbnailUri,
                description: detail.description,
                tags: {"作者": detail.author ? [detail.author] : [], "题材": meta?.tags || []},
                chapters,
                updateTime: entries[entries.length - 1].display_open_at,
                url: first.viewer_uri,
            };
        },

        loadEp: async (comicId, epId) => {
            const {product} = await this.episode(epId);
            if (String(product.series.id) !== comicId) throw "该章节不属于当前作品";
            const scrambled = product.pageStructure?.choJuGiga === "baku";
            // 片段仅携带图片处理标记，请求时移除，离线缓存也能使用相同的处理方式。
            const images = (product.pageStructure?.pages || []).filter((p) => p.type === "main" && p.src).map((p) => p.src + (scrambled ? "#yurt-baku" : ""));
            if (!images.length) throw "该章节当前未公开，需在官网购买或等待开放";
            return {images};
        },

        onImageLoad: (url) => ({
            url: url.replace(/#yurt-baku$/, ""),
            headers: this.headers(),
            modifyImage: url.endsWith("#yurt-baku") ? ICHICOMI_DESCRAMBLE : null,
        }),
        onThumbnailLoad: () => ({headers: this.headers()}),

        onClickTag: (namespace, tag) => {
            const genre = namespace === "题材" ? this.genre(tag) : null;
            return genre
                ? {page: "category", attributes: {category: "genres/" + genre[0]}}
                : {page: "search", attributes: {keyword: tag}};
        },
        enableTagsTranslate: false,
    };
}
