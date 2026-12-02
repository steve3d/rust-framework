# 功能开关

- [简介](#introduction)
- [配置](#storage)
    - [features 表](#the-features-table)
- [定义功能](#defining-features)
    - [存储名称](#stored-names)
    - [异步功能、服务与配置](#services-and-config)
- [富类型值](#rich-values)
- [检查功能](#checking-features)
    - [用户](#users)
    - [团队与其他作用域](#teams-and-other-scopes)
    - [访客](#guests)
    - [应用级功能](#application-wide-features)
    - [中间件](#middleware)
    - [向页面共享功能开关](#sharing-features-with-pages)
    - [预加载](#eager-loading)
- [更新值](#updating-values)
    - [一次性更新所有作用域](#every-scope-at-once)
    - [清理功能开关](#purging-features)
- [按名称查找开关](#flags-by-name)
- [自定义存储](#custom-stores)
- [测试](#testing)

<a name="introduction"></a>
## 简介

功能开关（Feature Flags）让你无需在每一步都重新部署即可渐进式地发布新功能。你可以先为内部员工启用新 API，再扩大到百分之一的客户，最终向所有人开放。你还可以运行 A/B 实验，例如向每位用户展示三种按钮颜色之一，并保留转化率最高的版本。

在 Laravel 中，功能开关是一个 Rust 函数，用于确定针对某个用户、团队或整个应用的初始值。Laravel 会存储解析后的值，使用户在随后的每次请求中获得一致的体验，直到你显式更新或清理它。

<a name="storage"></a>
## 配置

默认情况下，Laravel 将功能开关的值持久化到数据库中，使每台服务器对每个用户的开关状态达成一致，且值在部署后得以保留。使用以下环境变量配置功能开关存储：

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `FEATURE_STORE` | `database` | `database`、`memory` 或[自定义存储](#custom-stores)的名称。 |
| `DB_FEATURE_CONNECTION` | 默认连接 | `database` 存储使用的数据库连接。 |
| `DB_FEATURE_TABLE` | `features` | `database` 存储使用的表名。 |

`memory` 存储将解析后的值保存在每个进程的内存中，并在重启时丢弃。它非常适合本地开发和测试，且当应用未配置数据库时会自动使用。

<a name="the-features-table"></a>
### features 表

`database` 存储需要一张 `features` 表，该表默认不会自动创建。请在[迁移](migrations.md#framework-tables)中使用 `laravel::feature::table!()` 创建它：

```rust
// database/migrations/2026_01_01_000000_create_features_table.rs
laravel::feature::table!();
```

如果你想自定义该表（例如使用不同的表名或添加列），请将宏替换为其展开后的迁移代码并进行编辑：

```rust
// database/migrations/2026_01_01_000000_create_features_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("features", |table| {
            table.id();
            table.string("name");
            table.string("scope");
            table.text("value");
            table.timestamps();
            table.unique(["name", "scope"]);
        })
        .await
}
```

请保留 `name` 和 `scope` 上的唯一索引，以确保针对同一用户的并发首次检查始终收敛到单个存储值。

<a name="defining-features"></a>
## 定义功能

使用 `#[flag]` 注解函数即可定义一个功能开关。Laravel 会自动发现所有 `#[flag]` 函数而无需手动注册，你可以将它们集中组织在 `src/features.rs` 中。该函数接收其所评估的作用域（通常为 `&User`），并返回该功能是否激活。例如，下面这个开关为员工和 1% 的其他用户启用新 API：

```rust
// src/features.rs
use laravel::feature::flag;
use laravel::lottery::Lottery;

use crate::models::User;

#[flag]
pub fn new_api(user: &User) -> bool {
    user.is_staff || Lottery::odds(1, 100).draw()
}
```

该函数在每位用户首次检查时运行一次，Laravel 会存储其返回值。后续检查会直接读取存储的值而不再调用该函数，因此每位用户只会进行一次[抽奖（lottery）](lottery.md)并保持该结果。

`#[flag]` 会生成一个与函数同名的单元结构体，你在检查该功能时需传入它。拼写错误的功能名称会在编译期失败。

> [!NOTE]
> 由于 `#[flag]` 定义了一个与函数同名的单元结构体，编写 `let new_api = user.features().active(new_api).await?` 将无法编译，因为 Rust 会把 `let` 模式中的 `new_api` 当作该结构体。请改为导入模块并引用 `features::new_api`。

<a name="stored-names"></a>
### 存储名称

除非你使用 `name` 覆盖，否则 Laravel 会以函数名称存储每个开关。由于重命名函数会导致已存储的旧行成为孤立数据，因此在重构时请保留原始存储名称：

```rust
use laravel::feature::flag;

use crate::models::User;

#[flag(name = "new_api")]
pub fn new_servers_api(user: &User) -> bool {
    user.is_staff
}
```

你也可以使用 `name` 为开关赋予更简洁的标识符（如 `purchase-button`），以便在模板或管理页面中使用。

<a name="services-and-config"></a>
### 异步功能、服务与配置

`#[flag]` 函数可以是 `async` 并返回 `laravel::Result`，使其能够查询数据库或外部服务。例如，下面这个开关为至少发表了十篇文章的作者启用新编辑器：

```rust
use laravel::feature::flag;

use crate::models::{Post, User};

#[flag]
pub async fn new_editor(user: &User) -> laravel::Result<bool> {
    let published = Post::query()
        .filter(Post::user_id.eq(user.id))
        .filter(!Post::published_at.is_null())
        .count()
        .await?;

    Ok(published >= 10)
}
```

如果函数返回错误，检查会传播该错误而不存储任何内容，下一次检查时会再次调用该函数。

在作用域参数之后，开关函数还可以按任意顺序接收 `Inject<T>` [服务](container.md#in-handlers)和 `Section<T>` [配置节](configuration.md#your-own-config-sections)。Laravel 仅在首次为某作用域运行该函数时解析它们，因此日后更改配置不会改变已经存储的值。

<a name="rich-values"></a>
## 富类型值

并非所有功能开关都是简单的布尔值。对于多变体实验（例如为“Buy now”按钮测试三种颜色），请返回 `Option<T>`，其中 `Some(value)` 表示启用并带有该变体，`None` 表示未启用。值类型必须实现 `Serialize`、`Deserialize` 和 `Clone`：

```rust
use laravel::feature::flag;
use serde::{Deserialize, Serialize};

use crate::models::User;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ButtonColor {
    BlueSapphire,
    SeafoamGreen,
    TartOrange,
}

#[flag(name = "purchase-button")]
pub fn purchase_button(user: &User) -> Option<ButtonColor> {
    Some(match user.id % 3 {
        0 => ButtonColor::BlueSapphire,
        1 => ButtonColor::SeafoamGreen,
        _ => ButtonColor::TartOrange,
    })
}
```

Laravel 会将富类型值存储为 JSON，例如 `"seafoam-green"`。如果已存储的值无法再反序列化为预期类型（例如你移除了某个枚举变体），Laravel 会重新运行开关函数并存储新结果。

<a name="checking-features"></a>
## 检查功能

每次检查都将一个功能开关与一个作用域（例如用户或团队）配对。在作用域上调用 `.features()`（由 prelude 中的 `HasFeatures` 特征提供），然后调用 `active` 或 `value`。

<a name="users"></a>
### 用户

用户模型自动支持 `.features()`。在处理函数中，提取 `Authenticated<User>` 并调用 `active`：

```rust
use laravel::prelude::*;

use crate::features;
use crate::models::User;

pub async fn index(user: Authenticated<User>) -> laravel::Result<Response> {
    if user.features().active(features::new_api).await? {
        return servers::v2::index().await;
    }

    servers::v1::index().await
}
```

使用 `value` 检索开关函数返回的类型化结果，无论是 `bool` 还是[富类型值](#rich-values)：

```rust
match user.features().value(features::purchase_button).await? {
    Some(color) => {
        // Show the button in this color...
    }
    None => {
        // Don't show the button...
    }
}
```

Laravel 会在当前请求的剩余生命周期内将每个已解析的值缓存在内存中，因此对同一用户多次检查同一功能只会查询存储一次。后续请求会再次从存储读取。

<a name="teams-and-other-scopes"></a>
### 团队与其他作用域

要将功能开关的作用域限定到整个团队（例如每个团队成员都应看到的新账单页面），请在 `Team` 模型上实现 `HasFeatures`。`feature_key` 返回 Laravel 用于存储该团队值的稳定标识符：

```rust
use laravel::feature::{HasFeatures, ScopeKey};

use crate::models::Team;

impl HasFeatures for Team {
    fn feature_key(&self) -> ScopeKey {
        ScopeKey::new("Team", self.id)
    }
}
```

请使用简短、永久的作用域类型名称（如 `"Team"`）。更改作用域类型名称会使该类型此前存储的值成为孤立数据。

团队作用域的开关函数接收 `&Team`。例如，下面这个开关为拥有 50 个及以上席位的团队以及 1% 的较小团队启用新版账单页面：

```rust
use laravel::feature::flag;
use laravel::lottery::Lottery;

use crate::models::Team;

#[flag]
pub fn billing_v2(team: &Team) -> bool {
    team.seats >= 50 || Lottery::odds(1, 100).draw()
}
```

直接在已加载的 `Team` 上检查该功能：

```rust
if team.features().active(features::billing_v2).await? {
    return Ok(Redirect::to("/billing/v2").into_response());
}
```

每个开关都绑定了其作用域类型，因此在 `User` 上检查团队功能会在编译期报错。

<a name="guests"></a>
### 访客

接收 `&User` 的开关对访客会直接评估为未激活，而不会运行函数。若要同时为访客评估开关，请接收 `Option<&User>`。Laravel 会为访客传入 `None`，且所有访客共享单个存储值：

```rust
use laravel::feature::flag;

use crate::models::User;

#[flag]
pub fn holiday_banner(user: Option<&User>) -> bool {
    user.is_none_or(|user| !user.is_staff)
}
```

在已登录用户和访客均可访问的处理函数中，提取 `Auth<User>` 并直接在 `auth.user()` 返回的 `Option<User>` 上调用 `.features()`（当为 `None` 时，Laravel 会为访客评估开关）：

```rust
use laravel::auth::Auth;
use laravel::prelude::*;

use crate::features;
use crate::models::User;

pub async fn home(auth: Auth<User>) -> laravel::Result<Response> {
    let user = auth.user().await?;

    if user.features().active(features::holiday_banner).await? {
        // Show the banner...
    }

    Ok(view("home", ()).into_response())
}
```

当你想在没有 `Option<User>` 的情况下直接检查或更新访客作用域时，请调用 `feature::guest::<User>()`。

<a name="application-wide-features"></a>
### 应用级功能

当某个功能对所有人具有单一全局值时（例如计划维护横幅），请定义一个不带作用域参数的 `#[flag]` 函数：

```rust
use laravel::feature::flag;

#[flag]
pub fn maintenance_banner() -> bool {
    false
}
```

使用 `laravel::feature` 中的顶层函数检查和更新应用级功能：

```rust
use laravel::feature;

if feature::active(features::maintenance_banner).await? {
    // ...
}
```

<a name="middleware"></a>
### 中间件

要将路由限制为仅已启用某功能的用户可访问，请附加 `RequireFeature` 中间件。当功能未激活时，Laravel 会响应 `400 Bad Request`：

```rust
use laravel::feature::RequireFeature;
use laravel::prelude::*;

use crate::features;

pub fn routes(route: &mut Router) {
    route
        .get("/api/servers", servers::index)
        .middleware(RequireFeature::new(features::new_api));
}
```

要同时要求多个功能，请为每个功能附加一个 `RequireFeature`。要在功能未激活时返回自定义响应，请链式调用 `.otherwise(..)` 并传入处理函数：

```rust
route
    .get("/servers", servers::index)
    .middleware(
        RequireFeature::new(features::new_api)
            .otherwise(async || Redirect::to("/upgrade")),
    );
```

`RequireFeature` 支持用户级功能和应用级功能。对于团队作用域的功能，请编写自定义[中间件](middleware.md)来解析团队并调用 `team.features().active(..)`。

<a name="sharing-features-with-pages"></a>
### 向页面共享功能开关

前端页面经常需要功能开关来显示或隐藏 UI 元素。调用 `.all()` 会将针对该作用域类型定义的每个功能作为按存储名称索引的 JSON 对象返回，未激活的开关设为 `false`，富类型值序列化为 JSON：

```json
{ "new_api": true, "purchase-button": "seafoam-green", "holiday_banner": false }
```

在 [Inertia](inertia.md) 应用中，从中间件的 [`share`](inertia.md#shared-data) 方法共享此对象，使每个页面都能收到它：

```rust
// src/http/middleware/handle_inertia_requests.rs
use laravel::inertia::{self, Props, props};
use laravel::prelude::*;

use crate::models::User;

impl inertia::Middleware for HandleInertiaRequests {
    async fn share(&self, request: &Request) -> laravel::Result<Props> {
        let user: Option<User> = request.user().await?;
        let features = user.features().all().await?;

        Ok(props! {
            features => features,
        })
    }
}
```

对于服务端渲染的[模板](templates.md)，请将 `ShareFeatures` 追加到 `src/app.rs` 的 `web` 中间件组中：

```rust
use laravel::feature::ShareFeatures;

.with_middleware(|middleware, _| {
    middleware.web(|web| {
        web.append(ShareFeatures::<User>::new());
    });
})
```

模板随后可以使用开关的存储名称调用 `feature(name)`。传入未定义的开关名称会导致模板渲染失败：

```jinja
{% if feature("new_api") %}
    <a href="/api/docs">Try the new API</a>
{% endif %}

{% if feature("purchase-button") == "tart-orange" %}
    <button class="bg-orange-500">Buy now</button>
{% endif %}
```

> [!WARNING]
> 在 UI 中隐藏链接或按钮并不能保护其背后的路由。请务必在路由处理函数中检查功能开关，或使用 [`RequireFeature`](#middleware) 保护它。

<a name="eager-loading"></a>
### 预加载

当渲染作用域列表（例如团队表格）并在每个作用域上检查某个功能时，逐个查询会导致对存储的 N+1 查找。请在循环前调用 `feature::load`，通过单次查询获取所有作用域的值：

```rust
use laravel::feature;

feature::load(features::billing_v2, &teams).await?;

for team in &teams {
    let billing = team.features().active(features::billing_v2).await?;

    // ...
}
```

<a name="updating-values"></a>
## 更新值

你可以从处理函数、命令或任务中以编程方式更新作用域的存储值（例如向客户授予某功能的抢先体验权限）：

```rust
use crate::features::{self, ButtonColor};

user.features().activate(features::new_api).await?;

user.features()
    .activate_with(features::purchase_button, ButtonColor::TartOrange)
    .await?;

user.features().deactivate(features::new_api).await?;
user.features().forget(features::purchase_button).await?;
```

布尔开关使用 `activate`，富类型值开关使用 `activate_with`。调用 `forget` 会删除存储的行，使下一次检查重新运行开关函数。对于应用级功能，请调用对应的顶层函数，例如 `feature::deactivate(features::maintenance_banner).await?`。

<a name="every-scope-at-once"></a>
### 一次性更新所有作用域

一旦某个功能准备好全面发布或实验产生了胜出方案，请调用 `feature::everyone()` 一次性更新该开关的所有已存储条目：

```rust
use laravel::feature;

use crate::features::{self, ButtonColor};

feature::everyone().activate(features::new_api).await?;

feature::everyone()
    .activate_with(features::purchase_button, ButtonColor::SeafoamGreen)
    .await?;
```

`activate`、`activate_with` 和 `deactivate` 仅修改数据库中已经存储的条目。从未被检查过的用户在其首次检查时仍会收到开关函数的计算结果，因此在最终确定发布时请一并更新开关函数。调用 `forget` 会删除所有已存储条目，使所有作用域在下次检查时重新求值函数。

<a name="purging-features"></a>
### 清理功能开关

使用 `feature:purge` 命令从存储中删除已存储的功能开关行。清理代码中仍在定义的功能开关会使其在下次检查时从 `#[flag]` 函数重新计算，而清理已移除的功能开关则会清除其旧数据行：

```shell
laravel feature:purge new_api purchase-button
```

不带名称运行 `feature:purge` 会清理所有已存储的功能，使每个已定义的开关都重新求值。传入 `--except` 可保留特定名称，或传入 `--except-defined`（例如在部署期间）以仅清理应用中已不再定义的开关：

```shell
laravel feature:purge --except-defined
```

<a name="flags-by-name"></a>
## 按名称查找开关

管理后台或 API 接收的是字符串形式的开关名称，而非编译期 `#[flag]` 类型。调用 `feature::find` 按存储名称查找开关并返回 `AnyFlag`（未定义时返回 `None`）。所有检查和变更方法都接受 `AnyFlag`，富类型值以 JSON 形式传入。

例如，下面这个处理函数在 `PUT /admin/users/{user}/flags` 为用户更新开关（请使用管理员[授权](authorization.md)保护该路由）：

```rust
use laravel::feature;
use laravel::http::NoContent;
use laravel::prelude::*;

use crate::models::User;

#[laravel::input]
#[validate(anyone)]
pub struct UpdateFlag {
    #[validate(required)]
    name: String,
    value: Option<serde_json::Value>,
}

pub async fn update(
    user: User,
    Valid(input): Valid<UpdateFlag>,
) -> laravel::Result<NoContent> {
    let flag = feature::find(&input.name).or_abort(404)?;

    match input.value {
        Some(value) => user.features().activate_with(flag, value).await?,
        None => user.features().deactivate(flag).await?,
    }

    Ok(NoContent)
}
```

JSON 值必须能够反序列化为该开关的预期类型（例如 `"seafoam-green"` 对应 `ButtonColor::SeafoamGreen`）。无效的 JSON 值会返回指明该开关的 `422` 响应，而不会修改存储。要列出应用中定义的每个开关，请调用 `feature::defined()`。

<a name="custom-stores"></a>
## 自定义存储

要将功能开关持久化到其他后端（例如 Redis 或外部功能开关服务），请实现 `laravel::feature::FeatureStore`。值以按功能名称和作用域索引的 JSON 字符串形式传递：

```rust
use laravel::feature::{FeatureStore, ScopeKey, StoredValues};

pub struct RedisFeatureStore;

impl FeatureStore for RedisFeatureStore {
    async fn get_many(
        &self,
        features: &[&str],
        scopes: &[ScopeKey],
    ) -> laravel::Result<StoredValues> {
        // Read every pair's value in one round trip...
        todo!()
    }

    async fn add(
        &self,
        feature: &str,
        scope: &ScopeKey,
        value: &str,
    ) -> laravel::Result<Option<String>> {
        // Store the value unless the scope has one, returning any existing value...
        todo!()
    }

    async fn set(
        &self,
        feature: &str,
        scope: &ScopeKey,
        value: &str,
    ) -> laravel::Result<()> {
        // Store the value, replacing any earlier one...
        todo!()
    }

    async fn update_all(&self, feature: &str, value: &str) -> laravel::Result<()> {
        // Replace every stored value of the feature...
        todo!()
    }

    async fn forget(&self, feature: &str, scope: &ScopeKey) -> laravel::Result<()> {
        // Delete the scope's value...
        todo!()
    }

    async fn purge(&self, features: &[&str]) -> laravel::Result<()> {
        // Delete every value of these features...
        todo!()
    }

    async fn stored_names(&self) -> laravel::Result<Vec<String>> {
        // Return the name of every feature that has a stored value...
        todo!()
    }
}
```

`add` 必须以原子方式执行检查与插入（例如忽略唯一键冲突的插入），以便并发的首次检查能收敛到同一个值。由远程功能开关服务支持的存储还可以实现 `defined_for`，以暴露未在 Rust 中声明的开关，调用方随后可通过 `user.features().find(name)` 查找它们。

在 `src/app.rs` 的 `with_services` 中注册你的自定义存储，然后通过 `FEATURE_STORE=redis` 选择它：

```rust
Application::configure()
    .with_services(|app| {
        app.features()
            .extend("redis", |_app| async { Ok(RedisFeatureStore) });
    })
```

扩展包可以在其[服务提供者](packages.md#service-providers)的 `register` 方法中通过 `app.features().extend(..)` 注册自定义存储。

<a name="testing"></a>
## 测试

测试默认使用 `memory` 存储，且每个测试都在从空存储开始的隔离应用中运行，因此不需要 `features` 表。

使用 `feature::fake` 在测试的剩余时间内跨所有作用域固定某个功能的值：

```rust
use laravel::feature;
use laravel::testing::prelude::*;

use app::features::{self, ButtonColor};

#[laravel::test]
async fn the_new_api_lists_servers(app: Application) {
    feature::fake(features::new_api, true);
    feature::fake(features::purchase_button, Some(ButtonColor::TartOrange));

    app.get("/api/servers").await.assert_ok();
}
```

要按作用域返回不同的值，请调用 `feature::fake_using`，传入接收开关作用域参数（如 `&User`）的闭包：

```rust
feature::fake_using(features::new_api, |user| user.id == 1);
```

对于使用[抽奖（lottery）](lottery.md#testing)的功能，你可以调用 `Lottery::always_win()` 或 `Lottery::always_lose()`。在关注特定开关的 HTTP 测试中，请优先使用 `feature::fake` 而非 `Lottery::fix`，因为 Session 会话垃圾回收和 `ShareFeatures` 可能会在你的处理函数运行之前消耗掉固定的抽奖结果。
