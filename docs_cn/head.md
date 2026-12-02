# Head 元数据

- [简介](#introduction)
- [渲染 Head](#rendering-the-head)
    - [在视图中](#in-views)
    - [在 Inertia 页面中](#in-inertia-pages)
- [设置默认元数据](#setting-defaults)
    - [页面标题](#titles)
    - [错误页面](#error-pages)
- [为路由配置元数据](#metadata-for-routes)
- [为页面配置元数据](#metadata-for-a-page)
    - [各层级如何合并](#how-layers-combine)
- [Open Graph 与 Twitter](#open-graph-and-twitter)
- [图标、预加载提示及其他标签](#icons-hints-and-other-tags)
- [结构化数据](#structured-data)
- [测试 Head 元数据](#testing-the-head)

<a name="introduction"></a>
## 简介

当有人在搜索结果中发现你的产品，或在聊天软件中分享链接时，展示出来的标题、描述和预览图都来自文档的 `<head>`。由于搜索引擎爬虫和链接预览服务会在任何 JavaScript 执行之前就读取初始 HTML 响应，这些标签必须在服务端完成渲染。`laravel::head` 为[视图](views.md)和 [Inertia](inertia.md) 页面统一在服务端构建文档 Head 元数据。

你通过 `Head` 值来描述元数据。应用可以设置全局默认值，路由可以附加静态元数据，处理器则可以在返回响应前合并针对当前请求的元数据。例如，下面这个处理器根据商品模型的字段设置标题和描述：

```rust
use laravel::head::{self, Head};
use laravel::prelude::*;
use laravel::view::View;

use crate::models::Product;

pub async fn show(product: Product) -> laravel::Result<View> {
    head::merge(Head::new().title(&product.name).description(&product.summary));

    Ok(view("products.show", data! { product }))
}
```

<a name="rendering-the-head"></a>
## 渲染 Head

新建的应用已经在 Inertia 的根视图中配置好了 Head 元数据渲染。如果你为服务端渲染的视图创建了布局，请同样在其中加入 `head()` 辅助函数。

<a name="in-views"></a>
### 在视图中

在布局模板的 `<head>` 内、紧随 `charset` 和 `viewport` 等静态标签之后调用 `head()`：

```html
<!-- resources/views/layouts/app.html -->

<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    {{ head() }}
</head>
```

由于 Head 会随视图一同渲染，请务必在处理器返回前调用 `head::merge`。随后在 `{{ head() }}` 之后使用 [`vite(..)`](templates.md#assets-with-vite) 加载样式表和脚本。

<a name="in-inertia-pages"></a>
### 在 Inertia 页面中

Inertia 的[根视图](inertia.md#the-root-view)使用 `{{ inertia_head }}` 而非 `head()` 来渲染元数据。同时，Laravel 还会把页面的标签放进 `head` 属性（Prop）中，以便 Inertia 客户端在用户切换页面时同步更新文档 Head。新应用已在 `resources/js/app.tsx` 中通过 `serverHead` 选项启用了此功能：

```ts
createInertiaApp({
    serverHead: true,
    // ...
});
```

请不要配置 Inertia 客户端的 `title` 回调，因为 Laravel 已经在服务端应用了你的[标题模板](#titles)。请统一使用 `head::merge` 设置标题、描述和社交分享标签，仅将 Inertia 的 `<Head>` 组件保留给服务端未渲染的标签（如果两者都设置了 `<title>`，客户端会在水合后覆盖标题，而爬虫看到的依然是服务端输出的标题）。

执行[局部重载（Partial reload）](inertia.md#lazy-deferred-and-other-props)时（如 `router.reload({ only: ['reviews'] })`），响应会省略 `head` 属性，从而在刷新其他属性的同时保留页面现有的 Head 标签。

<a name="setting-defaults"></a>
## 设置默认元数据

开箱即用时，Laravel 会自动在每个页面标题后追加应用名称，如 `About · Laravel`。大多数应用还会希望为所有页面设置默认的描述、规范 URL（Canonical URL）和社交分享标签。你可以在 `src/app.rs` 的 `with_head` 中配置这些默认值：

```rust
use laravel::head::{Head, OgType, TwitterCard};
use laravel::prelude::*;

Application::configure()
    .with_head(|head, config| {
        head.defaults(
            Head::new()
                .description("Build something great.")
                .canonical()
                .og_type(OgType::Website)
                .og_site_name(&config.app.name)
                .twitter_card(TwitterCard::SummaryLargeImage),
        );
    })
```

`canonical()` 会为当前 URL（不含查询字符串）输出 `<link rel="canonical">` 标签，因此 `/products?utm_source=news` 和 `/products` 会共享同一个规范 URL。若需保留特定的查询参数（例如分页参数），请使用 `canonical_with_query(["page"])`；若需指向完全不同的 URL，请使用 `canonical_url("/products/1")`。

<a name="titles"></a>
### 页面标题

页面标题会通过标题模板进行格式化，其中的 `%s` 会被替换为页面自身的标题。默认模板为 `%s · {app name}`，因此 `title("About")` 会渲染为 `About · Laravel`。未设置标题的页面将仅显示应用名称；而在全局默认值中直接设置的 `title(...)` 则会原样渲染，不套用模板。

若要在全局或某个路由组（例如后台管理区）自定义标题模板，请调用 `title_template`。若要在单个页面绕过模板，请使用 `exact_title`：

```rust
Head::new().title_template("%s | Laravel News")

Head::new().exact_title("Laravel | The Rust Web Framework")
```

<a name="error-pages"></a>
### 错误页面

默认情况下，每个错误页面都使用其 HTTP 状态原因短语作为标题，例如 `Not Found · Laravel`。由于搜索引擎不应该索引错误页面（且 `404` 页面也适合配上一句更友好的描述），你可以在 `with_head` 中通过 `errors` 为所有错误页面配置元数据，或通过 `error` 为特定状态码配置元数据：

```rust
use laravel::head::{Head, Robots};
use laravel::prelude::*;

Application::configure()
    .with_head(|head, _| {
        head.errors(Head::new().robots([Robots::NoIndex, Robots::Follow]));

        head.error(
            404,
            Head::new().description("The page you are looking for could not be found."),
        );
    })
```

错误页面的元数据会覆盖任何路由或处理器的元数据，并同时应用于[错误视图](errors.md#error-pages)、[Inertia 错误页面](inertia.md#error-pages)以及自定义[渲染器](errors.md#rendering-errors)。除非错误元数据中显式设置，否则错误页面默认不输出规范链接（canonical）。

<a name="metadata-for-routes"></a>
## 为路由配置元数据

当页面的元数据是静态不变的（例如联系页面的标题，或整个后台管理区的 `robots` 规则），可以直接通过 `with_head` 将 `Head` 挂载到路由、路由组或资源路由上：

```rust
use laravel::head::{Head, Robots};
use laravel::prelude::*;

pub fn routes(route: &mut Router) {
    route
        .view("/contact", "contact")
        .with_head(Head::new().title("Contact Us").description("Get in touch."));

    route
        .with_head(Head::new().robots(Robots::None))
        .prefix("/admin")
        .group(|route| {
            route
                .get("/dashboard", admin::dashboard)
                .with_head(Head::new().title("Dashboard"));
        });
}
```

当嵌套路由组或单条路由设置了相同的标签时，Laravel 会采用最具体的设置：单条路由覆盖所属路由组，内层路由组覆盖外层路由组。

<a name="metadata-for-a-page"></a>
## 为页面配置元数据

大多数元数据取决于当前请求，例如特定商品的名称和图片。请在渲染响应前于处理器或中间件中调用 `head::merge`。同一次请求中可以多次调用 `head::merge`，后调用的设置会覆盖先前的设置。

例如，下面这个处理器根据商品的 `image_url` 和 `image_alt` 字段设置 Open Graph 图片，并禁止搜索引擎索引未发布的草稿：

```rust
use laravel::head::{self, Head, OgImage, OgType};
use laravel::prelude::*;
use laravel::view::View;

use crate::models::Product;

pub async fn show(product: Product) -> laravel::Result<View> {
    head::merge(
        Head::new()
            .title(&product.name)
            .og_type(OgType::Website)
            .og_image(
                OgImage::new(&product.image_url)
                    .alt(&product.image_alt)
                    .size(1200, 630),
            ),
    );

    if product.published_at.is_none() {
        head::merge(Head::new().hidden_from_robots());
    }

    Ok(view("products.show", data! { product }))
}
```

由于 `head::merge` 接收任何实现了 `Into<Head>` 的类型，你可以在模型旁边实现 `From<&Product> for Head`，然后在处理器中直接传入模型引用：

```rust
use laravel::head::Head;

impl From<&Product> for Head {
    fn from(product: &Product) -> Self {
        Head::new().title(&product.name).description(&product.summary)
    }
}
```

```rust
pub async fn show(product: Product) -> laravel::Result<View> {
    head::merge(&product);

    Ok(view("products.show", data! { product }))
}
```

<a name="how-layers-combine"></a>
### 各层级如何合并

Laravel 按优先级从低到高合并以下五个层级的元数据：

1. 应用名称，作为兜底标题。
2. 在 `src/app.rs` 中通过 `head.defaults(...)` 注册的全局默认值。
3. 路由组上的元数据，其次是直接挂载在路由上的元数据。
4. 请求处理过程中按调用顺序执行的每次 `head::merge(...)`。
5. 对于错误响应，以 HTTP 状态原因作为标题，其次应用 `head.errors(...)` 和 `head.error(status, ...)`。

对于 `title` 或 `description` 等单值标签，最高优先级层级会生效，而低优先级层级设置的其他标签仍会保留（因此当处理器只设置标题时，路由上配置的描述依然有效）。多值可重复标签（如多语言 `alternate`）会合并在一起，除非更高层级重新定义了同一条目。页面的 Open Graph 图片、视频或音频会替换掉全局默认值，避免商品图片与站点默认社交分享图同时出现。

<a name="open-graph-and-twitter"></a>
## Open Graph 与 Twitter

当用户在社交媒体或聊天应用中分享链接时，链接预览会读取页面的 Open Graph 和 Twitter Card 标签。配合前文[配置的全局默认值](#setting-defaults)，在 `/products/1` 处理器中调用 `head::merge`：

```rust
use laravel::head::{self, Head, OgImage};

head::merge(
    Head::new()
        .title("Trail Running Shoes")
        .description("Lightweight waterproof shoes built for mountain trails.")
        .og_image(OgImage::new("/images/shoes.jpg").alt("Trail Running Shoes")),
);
```

将在文档的 `<head>` 中生成以下标签：

```html
<title>Trail Running Shoes · Laravel</title>
<meta name="description" content="Lightweight waterproof shoes built for mountain trails.">
<link rel="canonical" href="https://example.com/products/1">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Laravel">
<meta property="og:title" content="Trail Running Shoes · Laravel">
<meta property="og:description" content="Lightweight waterproof shoes built for mountain trails.">
<meta property="og:image" content="https://example.com/images/shoes.jpg">
<meta property="og:image:alt" content="Trail Running Shoes">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Trail Running Shoes · Laravel">
<meta name="twitter:description" content="Lightweight waterproof shoes built for mountain trails.">
<meta name="twitter:image" content="https://example.com/images/shoes.jpg">
<meta name="twitter:image:alt" content="Trail Running Shoes">
```

只要页面设置了任意 Open Graph 标签，`og:title` 和 `og:description` 就会自动回退使用页面的标题和描述。同样地，只要页面设置了任意 Twitter 标签（例如默认的卡片类型），Twitter 标签就会自动回退使用 Open Graph 的值。通过 `og_title`、`og_description`、`twitter_title`、`twitter_description` 或 `twitter_image` 显式设置的值始终优先于这些回退值。

像 `/images/shoes.jpg` 这样的相对图片路径会自动扩展为绝对 URL，因为社交平台爬虫要求提供完整的 URL。

<a name="icons-hints-and-other-tags"></a>
## 图标、预加载提示及其他标签

浏览器还会从 `<head>` 读取网站图标（Favicon）、主题色、资源预加载提示以及 RSS/Atom 订阅源。大多数应用只需在 `with_head` 的 `head.defaults(...)` 中统一配置一次即可：

```rust
use laravel::head::{Feed, Head, Icon, ImageType, Link, Media, Preload};

head.defaults(
    Head::new()
        .theme_color("#ffffff")
        .theme_color_for(Media::Dark, "#111827")
        .icon(Icon::new("/favicon.svg").mime(ImageType::Svg))
        .apple_touch_icon(Icon::new("/apple-touch-icon.png").sizes("180x180"))
        .manifest("/site.webmanifest")
        .preconnect("https://fonts.bunny.net")
        .preload("/fonts/inter.woff2", Preload::Font)
        .alternate("fr", "https://example.com/fr/about")
        .feed(Feed::atom("/feed.atom").title("Laravel Atom"))
        .meta("format-detection", "telephone=no")
        .link(
            Link::new("search", "/opensearch.xml")
                .attr("type", "application/opensearchdescription+xml"),
        ),
);
```

对于没有专属辅助方法的标签，可以像最后两行那样使用 `meta` 或 `link`。

在分页页面上，可以将分页器（Paginator）传给 `paginated`。它会在规范 URL 中保留分页参数（如 `page` 或 `cursor`），并在存在上一页或下一页时自动输出 `<link rel="prev">` 和 `<link rel="next">` 标签：

```rust
use laravel::head::{self, Head};
use laravel::prelude::*;
use laravel::view::View;

use crate::models::Product;

pub async fn index() -> laravel::Result<View> {
    let products = Product::query().order_by(Product::id).paginate(15).await?;

    head::merge(Head::new().paginated(&products));

    Ok(view("products.index", data! { products }))
}
```

如果你没有使用分页器而是手动构建分页链接，请直接调用 `canonical_with_query(["page"])`、`prev_page` 和 `next_page`。

<a name="structured-data"></a>
## 结构化数据

搜索引擎会读取 JSON-LD 结构化数据来展示富媒体搜索结果（例如在商品搜索结果旁显示价格和库存状态）。在 `Head` 上调用 `schema` 即可输出 JSON-LD 脚本。`laravel::head::schema` 模块内置了 `Article`、`BlogPosting`、`Product`、`Offer`、`Brand`、`Breadcrumbs`、`Faq`、`Organization`、`Person`、`WebPage` 和 `WebSite` 等构建器：

```rust
use laravel::head::schema::{Availability, Breadcrumbs, Offer, Product};
use laravel::head::{self, Head};

head::merge(
    Head::new()
        .schema(
            Product::new().name("Running shoes").offers(
                Offer::new()
                    .price(49.99)
                    .currency("USD")
                    .availability(Availability::InStock),
            ),
        )
        .schema(
            Breadcrumbs::new()
                .item("Home", "https://example.com")
                .item("Shop", "https://example.com/shop"),
        ),
);
```

对于其他 schema.org 类型，可以使用 `Thing` 动态构建，例如 `Thing::new("Recipe").set("name", "Pancakes")`。如果需要在应用多处复用自定义结构化数据类型，请为实现了 `Serialize` 的结构体实现 `Schema` trait：

```rust
use laravel::head::schema::Schema;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JobPosting {
    title: String,
}

impl Schema for JobPosting {
    fn schema_type(&self) -> &str {
        "JobPosting"
    }
}
```

请省略空字段，而不要传入空字符串或 `None`。在[调试模式](configuration.md#debug-mode)下，包含空值的 Schema 会渲染失败并指出具体出错的字段路径；在生产环境中，Laravel 会记录警告并忽略该 Schema。

<a name="testing-the-head"></a>
## 测试 Head 元数据

在 [HTTP 测试](testing.md#making-requests)中，对响应调用 `assert_head()` 即可使用同一套断言检查 HTML 视图的 `<head>` 或 Inertia 页面的 `head` 属性：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn product_pages_have_social_tags(app: Application) {
    app.get("/products/1")
        .await
        .assert_head()
        .title("Trail Running Shoes · Laravel")
        .meta("og:title", "Trail Running Shoes · Laravel")
        .link("canonical", "http://localhost/products/1")
        .schema("Product")
        .missing("robots");
}
```

| 断言 | 检查内容 |
| --- | --- |
| `title(text)` | Head 中是否包含唯一的 `<title>` 且文本匹配。 |
| `meta(name, content)` | 指定 `name` 或 `property` 的 `<meta>` 标签内容是否匹配。 |
| `link(rel, href)` | 指定 `rel` 的 `<link>` 标签 URL 是否匹配。 |
| `schema(type)` | 是否存在指定 `@type`（如 `Product`）的 JSON-LD Schema。 |
| `has(key)`, `missing(key)` | 匹配指定键的标签（如 `robots`、`og:title` 或 `canonical`）是否存在或缺失。 |

若要验证[局部重载](inertia.md#testing-partial-reloads)确实省略了 `head` 属性，请重载页面并断言 `missing("head")`：

```rust
#[laravel::test]
async fn reviews_reload_without_the_head(app: Application) {
    app.get("/products/1")
        .await
        .assert_inertia()
        .reload_only(&["reviews"])
        .await
        .missing("head");
}
```
