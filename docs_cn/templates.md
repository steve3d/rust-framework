# 模板

- [简介](#introduction)
- [展示数据](#displaying-data)
    - [HTML 转义](#escaping)
    - [缺失数据](#missing-data)
    - [向脚本传递数据](#passing-data-to-scripts)
    - [Raw 原样输出块](#raw-blocks)
    - [注释](#comments)
- [表达式](#expressions)
    - [值、字段与列表项](#values-fields-and-items)
    - [运算符](#operators)
- [控制结构](#control-structures)
    - [If 条件语句](#if-statements)
    - [值测试（Tests）](#checking-values)
    - [循环](#loops)
    - [Loop 循环变量](#the-loop-variable)
    - [定义变量](#setting-variables)
- [布局](#layouts)
    - [引入子视图](#including-views)
- [使用宏构建组件](#components-with-macros)
    - [组件属性](#component-attributes)
- [Laravel 内置辅助函数](#laravels-helpers)
    - [使用 Vite 加载资源](#assets-with-vite)
    - [URL 生成](#urls)
    - [Head 元数据](#head-metadata)
    - [表单与 CSRF](#forms-and-csrf)
    - [验证错误与旧输入](#validation-errors-and-old-input)
    - [Session 数据](#session-data)
- [过滤器](#filters)
    - [可用过滤器](#available-filters)
    - [自定义过滤器与函数](#custom-filters-and-functions)
- [内置函数](#functions)
- [空白字符控制](#whitespace-control)
- [调试模板](#debugging-templates)

<a name="introduction"></a>
## 简介

Laravel 的[视图](views.md)采用 [Jinja](https://jinja.palletsprojects.com) 模板语法，由 [MiniJinja](https://docs.rs/minijinja) 负责渲染。模板提供了表达式、条件判断、循环、可复用布局、过滤器以及宏组件，让你的 HTML 保持整洁且富有表现力。

> [!NOTE]
> 想了解视图文件的存放位置以及处理器如何向其传递数据，请参阅[视图指南](views.md)。如需查看完整的模板语言参考，请参阅 [MiniJinja 语法文档](https://docs.rs/minijinja/latest/minijinja/syntax/index.html)。

<a name="displaying-data"></a>
## 展示数据

要输出传递给视图的数据，只需用双花括号包裹变量名。例如，如果处理器返回 `view("welcome", data! { name => "Samantha" })`，模板可以这样展示 `name`：

```html
<h1>Hello, {{ name }}</h1>
```

双花括号内可以使用任意[表达式](#expressions)，包括经过[过滤器](#filters)转换的值：

```html
Hello, {{ name|upper }}. You have {{ orders|length }} orders.
```

每个视图还可以直接访问 `app_name` 和 `app_url`，它们分别取自 `APP_NAME` 和 `APP_URL`。如果处理器显式传入了自定义的 `app_name` 或 `app_url`，则会覆盖默认值。

<a name="escaping"></a>
### HTML 转义

通过 `{{ ... }}` 输出的每个值都会自动进行 HTML 转义，因此包含 `<script>` 标签的用户输入会显示为纯文本而不会被执行。`None` 会输出为空，布尔值会输出为 `true` 或 `false`（例如 `aria-expanded="{{ open }}"`）。

若要不经转义直接输出受信任的 HTML，请应用 `safe` 过滤器：

```html
<article>{{ post.body_html|safe }}</article>
```

> [!WARNING]
> 请仅对完全受信任的 HTML 使用 `safe`，因为未转义的用户输入可能会向页面注入恶意脚本。当处理器生成受信任的 HTML 时，优先使用 [`with_html`](views.md#passing-markup) 传递。

列表和映射（Map）默认会以调试格式输出（如 `["a", "b"]`）。若要将列表格式化为可读文本，请使用 `join` 过滤器连接：`{{ tags|join(", ") }}`。

<a name="missing-data"></a>
### 缺失数据

引用或遍历一个未传递给视图的变量会直接报错，而不是静默渲染为空字符串。要检查某个变量是否已提供，请使用 `is defined`：

```html
{% if user is defined %}
    Hello, {{ user.name }}
{% else %}
    Hello, guest
{% endif %}
```

由于 `is defined` 会把 `None` 也视为已定义，当值可能缺失或为 `None` 时，请写作 `{% if user is defined and user is not none %}`。直接写 `{% if user %}` 也可以，但它对空字符串、数字 `0` 和空列表同样会求值为 `false`。

若要为缺失的变量提供回退值，请使用 `default` 过滤器：

```html
<title>{{ title|default(app_name) }}</title>
```

<a name="passing-data-to-scripts"></a>
### 向脚本传递数据

有时客户端 JavaScript 需要使用处理器传来的数据（例如图表的坐标点）。请使用 `js` 过滤器，它能安全地将值序列化到 `<script>` 标签以及带引号的 HTML 属性（如 Alpine 的 `x-data`）中。请务必为属性加上引号：

```html
<div x-data="{ points: {{ points|js }} }"></div>

<script>
    const points = {{ points|js }};
</script>
```

> [!WARNING]
> 切勿在双引号包裹的 HTML 属性中使用 `tojson`。因为 `tojson` 不会转义双引号，用户数据中的双引号可能会逃逸出属性边界。请改用 `js`，或者用单引号包裹 `tojson`，如 `data-points='{{ points|tojson }}'`。

<a name="raw-blocks"></a>
### Raw 原样输出块

有些前端库同样使用 `{{ ... }}` 语法。为了防止 MiniJinja 解析这部分标记，请将其包裹在 `raw` 块中以原样输出：

```html
{% raw %}
    <div>Hello, {{ name }}.</div>
{% endraw %}
```

<a name="comments"></a>
### 注释

模板注释在渲染时会被完全剥离，不会出现在最终生成的 HTML 中：

```html
{# 这条注释不会出现在页面中。 #}
```

<a name="expressions"></a>
## 表达式

<a name="values-fields-and-items"></a>
### 值、字段与列表项

字符串支持单引号或双引号，列表和映射采用类似 JSON 的语法：

```html
{{ "Hello" }} {{ 'world' }} {{ 42 }} {{ 3.14 }} {{ true }} {{ none }}

{% set colors = ["red", "green"] %}
{% set sizes = {"small": 12, "large": 18} %}
```

使用点表示法访问字段；当键名不是合法标识符时，请使用方括号表示法。按索引访问列表项（负数索引从末尾倒数），并使用范围切片截取列表：

```html
{{ user.name }}
{{ user["first-name"] }}
{{ orders[0].number }}
{{ orders[-1].number }}
{{ items[1:3]|join(", ") }}
```

<a name="operators"></a>
### 运算符

| 运算符 | 含义 |
| --- | --- |
| `+` `-` `*` `/` `%` | 算术运算：`10 / 4` 的结果为 `2.5`。 |
| `//` `**` | 整除与幂运算：`7 // 2` 为 `3`，`2 ** 3` 为 `8`。 |
| `==` `!=` `<` `<=` `>` `>=` | 比较运算。 |
| `and` `or` `not` | 布尔逻辑运算。 |
| `in` | 成员判断（适用于列表、字符串或映射）：`"admin" in roles`。 |
| `~` | 字符串拼接：`"Order #" ~ order.id`。 |
| `x if condition else y` | 行内条件表达式：`{{ "Active" if user.active else "Inactive" }}`。 |
| `x is test` | [值测试](#checking-values)，例如 `count is odd`。 |
| `x\|filter` | [过滤器](#filters)，例如 `name\|upper`。 |

<a name="control-structures"></a>
## 控制结构

<a name="if-statements"></a>
### If 条件语句

使用 `if`、`elif` 和 `else` 块按条件渲染标记：

```html
{% if orders|length == 1 %}
    You have one order.
{% elif orders %}
    You have {{ orders|length }} orders.
{% else %}
    You haven't ordered anything yet.
{% endif %}
```

使用 `not` 对条件取反，例如 `{% if not user.verified %}`。

<a name="checking-values"></a>
### 值测试（Tests）

若要在条件中测试某个值（例如判断数字是否为奇数），请使用 `is`（或 `is not`）后接测试名称：

```html
{% if user is defined %} ... {% endif %}
{% if loop.index is divisibleby(3) %}<hr>{% endif %}
{% if name is not none %} ... {% endif %}
```

完整列表请参阅 [MiniJinja 测试参考](https://docs.rs/minijinja/latest/minijinja/tests/index.html)。最常用的测试如下：

| 测试名 | 通过条件 |
| --- | --- |
| `defined`, `undefined` | 变量是否已传递给视图。 |
| `none` | 值为 `None`。 |
| `true`, `false`, `boolean` | 值为 `true`、`false` 或任意布尔值。 |
| `odd`, `even`, `divisibleby(n)` | 值为奇数、偶数或 `n` 的倍数。 |
| `number`, `integer`, `float`, `string` | 具备对应数据类型。 |
| `sequence`, `mapping`, `iterable` | 值为列表、映射或任意可迭代集合。 |
| `startingwith(text)`, `endingwith(text)` | 字符串以指定文本开头或结尾。 |
| `in(list)` | 出现在指定列表中（等价于 `in` 运算符）。 |
| `eq`, `ne`, `lt`, `le`, `gt`, `ge` | 对应 `==`、`!=`、`<`、`<=`、`>`、`>=`，常用于 `selectattr` 中。 |
| `safe` | 已被标记为受信任的 HTML。 |

<a name="loops"></a>
### 循环

使用 `for` 遍历列表。可选的 `else` 分支会在列表为空时渲染：

```html
<ul>
    {% for user in users %}
        <li>{{ user.name }}</li>
    {% else %}
        <li>No users.</li>
    {% endfor %}
</ul>
```

若要同时遍历映射的键和值，请应用 `items` 过滤器：

```html
{% for name, score in scores|items %}
    {{ name }}: {{ score }}
{% endfor %}
```

你可以在循环中内联使用 `if` 进行过滤，使用 `{% continue %}` 跳过本次迭代，或使用 `{% break %}` 提前结束循环：

```html
{% for user in users if user.active %}
    {% if loop.index > 10 %}{% break %}{% endif %}

    <li>{{ user.name }}</li>
{% endfor %}
```

<a name="the-loop-variable"></a>
### Loop 循环变量

在任何 `for` 循环内部，`loop` 变量都暴露了当前迭代的状态信息：

| 属性 | 说明 |
| --- | --- |
| `loop.index` | 当前迭代次数（从 1 开始）。 |
| `loop.index0` | 当前迭代索引（从 0 开始）。 |
| `loop.revindex`, `loop.revindex0` | 剩余迭代次数（分别倒数至 1 或 0）。 |
| `loop.first`, `loop.last` | 是否为第一项或最后一项。 |
| `loop.length` | 循环中的总元素数。 |
| `loop.previtem`, `loop.nextitem` | 上一项和下一项（在边界处未定义）。 |
| `loop.cycle(..)` | 在参数间循环切换，如 `loop.cycle("odd", "even")`。 |
| `loop.changed(..)` | 参数值自上次迭代以来是否发生变化，非常适合用于分组标题。 |

<a name="setting-variables"></a>
### 定义变量

使用 `set` 在模板内定义局部变量：

```html
{% set total = orders|map(attribute="total")|sum %}
```

块形式可以将渲染后的标记捕获到变量中：

```html
{% set greeting %}Welcome back, {{ user.name }}!{% endset %}
```

使用 `with` 将变量的作用域限定在单个块内：

```html
{% with heading = "Users", count = users|length %}
    <h2>{{ heading }} ({{ count }})</h2>
{% endwith %}
```

在循环内部赋值的变量不会跨迭代持久化。如果需要在循环中累加值，请将其保存在 `namespace` 对象上：

```html
{% set totals = namespace(paid=0) %}

{% for order in orders if order.paid %}
    {% set totals.paid = totals.paid + order.total %}
{% endfor %}

Paid: {{ totals.paid }}
```

<a name="layouts"></a>
## 布局

应用中的大多数页面都共享相同的外层结构，如页头、导航栏和页脚。只需在布局模板中定义一次公共结构，并用 `block` 标签标记出可替换的区域：

```html
<!-- resources/views/layouts/app.html -->

<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        <title>{% block title %}{% endblock %} - {{ app_name }}</title>
        {{ vite("resources/css/app.css") }}
    </head>
    <body>
        {% block sidebar %}
            <nav><a href="/users">Users</a></nav>
        {% endblock %}

        {% block content %}{% endblock %}
    </body>
</html>
```

子视图通过 `extends` 继承布局，并覆盖所需的块：

```html
<!-- resources/views/users/index.html -->

{% extends "layouts.app" %}

{% block title %}Users{% endblock %}

{% block content %}
    <ul>
        {% for user in users %}
            <li>{{ user.name }}</li>
        {% endfor %}
    </ul>
{% endblock %}
```

子视图未覆盖的块（如上例中的 `sidebar`）将保留布局中的默认内容。如果希望在保留布局内容的基础上追加新内容，请在子块中调用 `{{ super() }}`：

```html
{% block sidebar %}
    {{ super() }}

    <p>Filter users by role.</p>
{% endblock %}
```

布局还可以继承其他布局，且任何命名块都可以作为[片段](views.md#rendering-fragments)单独渲染。

<a name="including-views"></a>
### 引入子视图

使用 `include` 将一个模板嵌入到另一个模板中。被引入的模板会自动继承当前模板的所有变量：

```html
{% include "partials.nav" %}
```

若要向被引入的视图传递额外的局部作用域变量，请用 `with` 包裹：

```html
{% with heading = "Users" %}
    {% include "partials.header" %}
{% endwith %}
```

如果希望当文件不存在时静默跳过引入，请加上 `ignore missing`，例如 `{% include "partials.promo" ignore missing %}`。

<a name="components-with-macros"></a>
## 使用宏构建组件

当按钮、卡片等小型 UI 元素需要在多个页面中复用时，可以将它们定义为宏（Macros）。宏就像返回 HTML 标记的函数，支持带可选默认值的位置参数或关键字参数，并可存放在共享模板中：

```html
<!-- resources/views/components.html -->

{% macro button(label, type="button", variant="primary") %}
    <button type="{{ type }}" class="button button-{{ variant }}">{{ label }}</button>
{% endmacro %}

{% macro card(title) %}
    <section class="card">
        <h2>{{ title }}</h2>
        {{ caller() }}
    </section>
{% endmacro %}
```

在需要使用的模板中导入这些宏：

```html
{% import "components" as ui %}

{{ ui.button("Save", type="submit") }}

{% call ui.card("Orders") %}
    <p>{{ orders|length }} this week</p>
{% endcall %}
```

`call` 块会将内部的标记传给宏，并渲染在 `{{ caller() }}` 所在的位置。若想按名称直接导入特定宏而不需要命名空间前缀，请使用 `{% from "components" import button, card %}`。

<a name="component-attributes"></a>
### 组件属性

可复用组件通常需要接收任意 HTML 属性（如额外的 `class` 或 `data-*` 属性）。请以 `attrs={}` 映射接收它们，并用 `attributes(..)` 进行渲染。

调用 `merge` 可以为组件设置默认属性：其中 `class` 和 `style` 的值会与调用方传入的值合并，而其他所有调用方传入的属性则会覆盖默认值：

```html
<!-- resources/views/components/button.html -->

{% macro button(variant="primary", attrs={}) -%}
    <button {{ attributes(attrs).merge(
        type="button",
        class=[
            "btn",
            {"btn-primary": variant == "primary", "btn-ghost": variant == "ghost"}
        ]
    ) }}>
        {{ caller() }}
    </button>
{%- endmacro %}
```

```html
{% from "components.button" import button %}

{% call button(variant="ghost", attrs={
    "class": "mr-2",
    "type": "submit",
    "data-order": order.id,
    "disabled": not order.can_ship,
}) %}
    Ship order
{% endcall %}
```

```html
<button type="submit" class="btn btn-ghost mr-2" data-order="42" disabled>
    Ship order
</button>
```

`attributes` 会自动转义字符串和数字。布尔值 `true` 会渲染为无值属性（如 `disabled`），而 `false`、`none` 或缺失的值则会省略该属性。`class` 支持传入列表以及条件映射（如 `["btn", {"active": is_active}]`）。

对于名称不是合法标识符的默认属性（如 `aria-label`），请将映射作为第一个参数传给 `merge`：`.merge({"aria-label": label}, class="icon")`。`attributes` 对象还提供以下方法：

| 方法 | 说明 |
| --- | --- |
| `only(..)`, `except(..)` | 仅保留或排除指定的属性：`attributes(attrs).except("id")`。 |
| `has(name)` | 返回指定属性是否存在。 |
| `get(name)` | 返回指定属性的值，不存在则返回 `none`。 |

封装另一个组件的组件可以先合并自己的默认值，再将属性继续向下透传：

```html
{% macro icon_button(icon, attrs={}) -%}
    {% call button(attrs=attributes(attrs).merge({"aria-label": icon}, class="icon-button")) %}
        <i class="icon-{{ icon }}"></i>
    {% endcall %}
{%- endmacro %}
```

<a name="laravels-helpers"></a>
## Laravel 内置辅助函数

每个模板都内置了 Laravel 辅助函数，用于加载静态资源、生成 URL、渲染 Head 元数据、保护表单以及读取 Session 数据。

<a name="assets-with-vite"></a>
### 使用 Vite 加载资源

`vite` 函数会为你的 [Vite](https://vite.dev) 入口文件渲染 `<script>` 和 `<link>` 标签。在 `npm run dev` 运行期间，标签指向 Vite 开发服务器以支持热更新；否则指向 `npm run build` 生成的生产构建产物：

```html
<head>
    {{ vite("resources/css/app.css") }}
</head>
```

每个入口文件都必须列在 `vite.config.ts` 的 `input` 中。新应用默认只列出了 `resources/js/app.tsx`（Inertia 页面通过它导入 `resources/css/app.css`），因此如果你在服务端渲染的布局中直接加载 `resources/css/app.css`，请记得将其添加到 `input` 中。对于 React 入口文件，请在 `{{ vite(...) }}` 之前加上 `{{ vite_react_refresh() }}`。

在调试模式下运行 Vite 开发服务器时，每当你的 Rust 应用因代码修改而重启，浏览器也会自动刷新。

<a name="content-security-policy-nonces"></a>
#### 内容安全策略（CSP）Nonce

严格的 `Content-Security-Policy` 响应头会拦截不带单次请求随机数（nonce）的内联脚本和外部脚本。若要为每次请求生成 nonce，可以编写一个[中间件](middleware.md)生成随机令牌，通过 `view::use_csp_nonce` 注册它，并在响应的 `Content-Security-Policy` 头中放行同一 nonce：

```rust
use laravel::http::{Next, Request, Response, middleware};
use laravel::view;

#[middleware]
pub async fn csp_headers(request: Request, next: Next) -> Response {
    let nonce = laravel::str::random(32);

    view::use_csp_nonce(&nonce);

    let response = next.run(request).await;

    response.with_header(
        "content-security-policy",
        format!("script-src 'nonce-{nonce}' 'strict-dynamic'; style-src 'nonce-{nonce}'"),
    )
}
```

设置之后，`vite(...)` 和 `vite_react_refresh()` 输出的每个 `<script>` 和 `<link>` 标签都会自动包含 `nonce="..."`。对于模板中的内联脚本（例如在页面绘制前应用访客的主题），请调用 `csp_nonce()`：

```html
<script nonce="{{ csp_nonce() }}">
    // 仅当 nonce 与响应头匹配时才会执行...
</script>
```

在处理器或中间件中，可以通过 `view::csp_nonce()` 获取相同的 nonce（返回 `Option<String>`）。

<a name="subresource-integrity"></a>
#### 子资源完整性（SRI）

[子资源完整性（Subresource Integrity）](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity)允许浏览器校验加载的脚本和样式表是否与构建产物完全一致。Vite 默认的 manifest 不包含完整性哈希，请安装 `vite-plugin-manifest-sri` 来生成它们：

```shell
npm install --save-dev vite-plugin-manifest-sri
```

将该插件添加到 `vite.config.ts` 中：

```ts
import manifestSRI from 'vite-plugin-manifest-sri';

export default defineConfig({
    plugins: [
        // ...
        manifestSRI(),
    ],
});
```

下次运行 `npm run build` 后，`vite(...)` 输出的每个标签都会带有对应文件的 `integrity` 属性，例如 `<script type="module" src="/build/assets/app-4f2a.js" integrity="sha384-..."></script>`。在 Vite 开发服务器运行期间，由于文件随保存实时变化，Laravel 会省略 `integrity` 属性。

<a name="urls"></a>
### URL 生成

`url` 函数为应用中的任意路径生成绝对 URL：

```html
<a href="{{ url("/about") }}">About us</a>
```

`route` 函数通过处理器路径（格式与 `route:list` 输出一致）为路由生成 URL。通常只需写出末尾片段即可，例如用 `posts::show` 代表 `app::http::handlers::posts::show`：

```html
<a href="{{ route("posts::show", post) }}">{{ post.title }}</a>
```

位置参数会按顺序填充路由 `{placeholders}`，规则与 [`laravel::url::route`](urls.md#route-parameters) 一致。传入映射或模型时，默认使用其 `id` 填充占位符，或使用占位符中指定的列名（如 `{post:slug}` 使用 `slug`）。关键字参数则按名称填充占位符，或追加到查询字符串中：

```html
{{ route("posts::index") }}                  {# http://localhost/posts #}
{{ route("posts::show", post) }}             {# http://localhost/posts/1 #}
{{ route("comments::show", post, comment) }} {# http://localhost/posts/1/comments/2 #}
{{ route("posts::index", page=2) }}          {# http://localhost/posts?page=2 #}
```

如果有多个处理器都以你指定的路径结尾，渲染会报错并列出所有匹配项，提示你写出更完整的模块路径。

若要引用[扩展包](packages.md#assets)提供的静态资源，请调用 `vendor_asset`，如 `{{ vendor_asset("inspire", "inspire.css") }}`。

> [!WARNING]
> 由于模板中的字符串不会被 Rust 编译器检查，重命名处理器或模块会导致引用它的模板失效。请编写渲染视图的 HTTP 测试，以便尽早发现失效的路由名称。

<a name="head-metadata"></a>
### Head 元数据

`head` 函数负责渲染页面的标题、描述、规范链接（canonical）及其他 [Head 元数据](head.md)：

```html
<head>
    <meta charset="utf-8">
    {{ head() }}
</head>
```

处理器可以在返回视图前调用 `head::merge` 来自定义页面的元数据。

<a name="forms-and-csrf"></a>
### 表单与 CSRF

向 `web` 组路由提交的表单必须包含 Session 的 [CSRF 令牌](csrf.md)。在表单内部调用 `csrf_field()` 即可渲染隐藏的 `_token` 输入框：

```html
<form method="POST" action="/profile">
    {{ csrf_field() }}

    <!-- ... -->
</form>
```

调用 `csrf_token()` 可直接输出原始 CSRF 令牌字符串，供需要发送 `X-CSRF-TOKEN` 请求头的 JavaScript 客户端使用。关于从 JavaScript 发送 CSRF 令牌的更多信息，请参阅 CSRF 防护指南的 [JavaScript 与 Inertia](csrf.md#javascript-and-inertia) 一节。

由于 HTML 表单仅支持 `GET` 和 `POST`，向 `PUT`、`PATCH` 和 `DELETE` 路由提交时，请使用[表单方法伪造](routing.md#form-method-spoofing)添加隐藏的 `_method` 字段：

```html
<form method="POST" action="{{ route("posts::destroy", post) }}">
    {{ csrf_field() }}
    <input type="hidden" name="_method" value="DELETE">

    <button type="submit">Delete post</button>
</form>
```

<a name="validation-errors-and-old-input"></a>
### 验证错误与旧输入

当表单[验证](validation.md#validating-in-a-handler)失败时，Laravel 会重定向回原页面，并将验证错误和旧输入提供给视图。调用 `error(..)` 可显示字段的第一条错误消息（字段无错误时不输出任何内容，因此也可用于 `if` 判断），调用 `old(..)` 则可回填用户之前输入的内容（若无旧输入则回退到第二个参数）：

```html
<input
    name="email"
    value="{{ old("email", user.email) }}"
    class="{{ "invalid" if error("email") }}"
>

{% if error("email") %}
    <p class="error">{{ error("email") }}</p>
{% endif %}
```

嵌套字段请使用“点”表示法，如 `error("address.city")` 和 `old("address.city")`。`old` 永远不会返回密码字段的值。

每个视图还会收到一个 `errors` 映射，包含每个字段的所有错误消息。你可以用它展示错误汇总（`{% if errors %}`），或列出某个字段的全部错误（`{% for message in errors.email %}`）。在[包含多个表单的页面](validation.md#pages-with-several-forms)上，请传入表单名称来读取对应表单的错误：`error("email", form="login")`。

<a name="session-data"></a>
### Session 数据

`session` 函数用于从 [Session](session.md) 中读取键值（例如闪存的状态提示横幅），若键不存在则返回 `none`：

```html
{% if session("status") %}
    <div class="alert">{{ session("status") }}</div>
{% endif %}
```

`csrf_token()`、`csrf_field()` 和 `session(..)` 均依赖 Session，因此仅在 `web` 组路由渲染的视图中可用。

<a name="filters"></a>
## 过滤器

过滤器通过 `|` 运算符对值进行转换。它们支持可选参数，并按从左到右的顺序链式执行：

```html
{{ name|title }}
{{ tags|join(", ") }}
{{ users|selectattr("active")|map(attribute="email")|join(", ") }}
```

<a name="available-filters"></a>
### 可用过滤器

以下是最常用的内置过滤器。完整列表请参阅 [MiniJinja 过滤器参考](https://docs.rs/minijinja/latest/minijinja/filters/index.html)。

| 字符串 | 说明 |
| --- | --- |
| `upper`, `lower` | 将文本转换为全大写或全小写。 |
| `title`, `capitalize` | 每个单词首字母大写，或仅首词首字母大写。 |
| `trim` | 去除两端空白字符。 |
| `replace(from, to)` | 替换匹配的文本。 |
| `split(separator)`, `lines` | 按分隔符或按行将字符串拆分为列表。 |
| `format(..)` | 填充 `%s` 占位符：`"%s of %s"\|format(page, pages)`。 |
| `urlencode` | 对文本进行百分号编码，用于 URL 查询字符串。 |

| 列表 | 说明 |
| --- | --- |
| `length`, `count` | 返回元素数量（同样适用于字符串和映射）。 |
| `join(separator)` | 将列表项拼接为单个字符串。 |
| `first`, `last` | 返回第一项或最后一项。 |
| `min`, `max`, `sum` | 返回最小值、最大值或总和。 |
| `sort`, `reverse`, `unique` | 排序、反转或去重（`sort(attribute="name")` 按字段排序）。 |
| `map(attribute=..)` | 从每项提取指定字段（`users\|map(attribute="email")`），或对每项应用过滤器（`map("upper")`）。 |
| `select(test)`, `reject(test)` | 保留或剔除满足测试的项：`numbers\|select("odd")`。 |
| `selectattr(field)`, `rejectattr(field)` | 保留或剔除指定字段为真或满足测试的项：`users\|selectattr("role", "eq", "admin")`。 |
| `groupby(field)` | 按字段分组为包含 `grouper` 和 `list` 的对象。 |
| `batch(size)`, `slice(count)` | 将列表按固定行数分组，或拆分为指定列数。 |

| 数字 | 说明 |
| --- | --- |
| `round(precision)` | 四舍五入到指定小数位：`price\|round(2)`。 |
| `abs` | 返回绝对值。 |
| `int`, `float` | 转换为整数或浮点数。 |

| 日期 | 说明 |
| --- | --- |
| `date(format)` | 使用 [strftime 语法](https://docs.rs/jiff/latest/jiff/fmt/strtime/)在 UTC 下格式化日期：`created_at\|date` 渲染为 `October 5, 2026`，`created_at\|date("%b %-d, %H:%M")` 渲染为 `Oct 5, 14:30`。传入 `tz="America/Chicago"` 可指定其他时区。 |
| `for_humans` | 格式化为相对于 [`laravel::now()`](time.md#the-current-time) 的可读时间，如 `3 minutes ago` 或 `in 2 hours`。 |
| `compact_for_humans` | 缩写相对时间中的单位：`{{ post.created_at\|compact_for_humans }}` 渲染为 `3m ago` 而非 `3 minutes ago`。 |

这些日期过滤器支持模型序列化出的 ISO 日期和时间戳字符串，如 `2026-10-05T14:30:00Z` 和 `2026-10-05`。

| 映射 | 说明 |
| --- | --- |
| `items` | 返回键值对，用于循环遍历。 |
| `dictsort` | 返回按键排序后的键值对。 |

| 其他 | 说明 |
| --- | --- |
| `default(value)`, `d(value)` | 变量未定义时返回回退值。 |
| `safe` | 将值标记为受信任的 HTML，不再进行转义。 |
| `escape`, `e` | 立即对值进行 HTML 转义。 |
| `js` | 安全编码为适用于[脚本与带引号属性](#passing-data-to-scripts)的格式。 |
| `tojson` | 将值序列化为 JSON。 |
| `pprint` | 格式化打印值以便调试。 |

<a name="custom-filters-and-functions"></a>
### 自定义过滤器与函数

当内置过滤器无法满足需求时，可以在 `src/app.rs` 的 `with_views` 中通过 `views.minijinja(...)` 注册自定义过滤器和函数。每个过滤器或函数本质上就是一个普通的 Rust 函数或闭包：

```rust
use laravel::prelude::*;

Application::configure()
    .with_views(|views, _| {
        views.minijinja(|environment| {
            environment.add_filter("money", |cents: i64| {
                format!("${}.{:02}", cents / 100, cents % 100)
            });

            environment.add_function("year", || laravel::now().year());
        });
    })
```

```html
{{ order.total|money }} &copy; {{ year() }}
```

扩展包也可以在其[服务提供者](packages.md#service-providers)的 `register` 方法中调用 `app.views().minijinja(...)` 来注册自定义过滤器与函数。Laravel 在 `laravel::view::minijinja` 重导出了 `Value` 等类型；此外，[`minijinja-contrib`](https://docs.rs/minijinja-contrib) crate 还提供了 `truncate` 和 `wordcount` 等额外过滤器。

<a name="functions"></a>
## 内置函数

除了 [Laravel 内置辅助函数](#laravels-helpers)和用于[功能开关](feature-flags.md#sharing-features-with-pages)的 `feature(..)` 之外，MiniJinja 还提供了以下内置函数：

| 函数 | 说明 |
| --- | --- |
| `range(stop)`, `range(start, stop, step)` | 生成数字序列：`{% for i in range(1, 6) %}`。 |
| `dict(..)` | 根据关键字参数构建映射：`dict(size="large", color="red")`。 |
| `namespace(..)` | 创建可变对象，用于[在循环中累加更新值](#setting-variables)。 |
| `debug()` | 输出当前作用域中的所有变量，用于[调试模板](#debugging-templates)。 |

<a name="whitespace-control"></a>
## 空白字符控制

在标签定界符内侧添加 `-` 可以剔除该侧周围的空白字符（包括换行符）：

```html
<ul>
    {%- for item in items %}
    <li>{{ item }}</li>
    {%- endfor %}
</ul>
```

<a name="debugging-templates"></a>
## 调试模板

渲染失败的模板（例如引用了拼写错误的变量）会产生服务端错误。在[调试模式](errors.md#debug-mode)下，错误页面会高亮显示模板的文件路径、行号以及周围源码。

若要检查模板当前作用域内所有可用的变量，可以直接输出 `debug()`：

```html
<pre>{{ debug() }}</pre>
```
