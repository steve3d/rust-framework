# 数据库：数据填充

- [简介](#introduction)
- [编写数据填充器](#writing-seeders)
    - [填充器的存放位置](#where-seeders-live)
    - [使用模型工厂](#using-model-factories)
    - [调用其他填充器](#calling-additional-seeders)
    - [静默模型事件](#muting-model-events)
    - [可重复运行的填充器](#seeders-you-can-run-again)
- [运行填充器](#running-seeders)
    - [迁移后立即填充](#seeding-after-migrating)
    - [选择数据库连接](#choosing-a-connection)
    - [在生产环境强制运行填充器](#forcing-seeding-production)
- [在测试中使用填充器](#seeding-in-tests)

<a name="introduction"></a>
## 简介

Laravel 支持使用数据填充器（Seeder）函数向数据库填充测试数据，让你在运行完迁移后立刻拥有测试账号、示例记录和基础参考数据。

填充器是一个标注了 `#[seeder]` 的异步函数。新应用将填充器存放在 `database/seeders` 目录中，除非另行指定，否则 `db:seed` 会运行默认的 `database` 填充器：

```rust
// database/seeders/mod.rs
use laravel::db::seeder;
use laravel::model::create;

use crate::models::User;

/// 填充应用数据库。
#[seeder(default, without_events)]
pub async fn database() -> laravel::Result<()> {
    // User::factory().count(10).create().await?;

    create!(User::factory() {
        name: "Test User",
        email: "test@example.com",
    })
    .await?;

    Ok(())
}
```

要使用默认填充器填充数据库，请执行 `db:seed` 命令：

```shell
laravel db:seed
```

<a name="writing-seeders"></a>
## 编写数据填充器

填充器不接收任何参数，并返回 `laravel::Result<()>`。在填充器内部，你可以使用 [`create!`](models.md#creating-models)、[查询构造器](queries.md)、原生 SQL 或[模型工厂](factories.md)来插入记录。函数名本身即为该填充器在 CLI 中的名称。例如，下面这个填充器创建了应用的默认角色：

```rust
// database/seeders/roles.rs
use laravel::db::seeder;
use laravel::model::row;

use crate::models::Role;

#[seeder]
pub async fn roles() -> laravel::Result<()> {
    let roles = ["admin", "editor", "viewer"].map(|name| row!(Role { name }));

    Role::upsert(roles, [Role::name], [Role::name]).await?;

    Ok(())
}
```

由于 `upsert` 按 `name` 匹配角色（假设 `name` 列上建有唯一索引），重复运行此填充器也不会插入重复行。

填充器像[控制台命令](console.md)一样在应用上下文中运行，因此 `config()`、`laravel::resolve` 以及你的模型都可以直接使用：

```rust
let importer = laravel::resolve::<CatalogImporter>().await?;
```

<a name="where-seeders-live"></a>
### 填充器的存放位置

新应用在 `src/lib.rs` 中将 `database/seeders` 挂载为 `seeders` 模块：

```rust
// src/lib.rs
#[path = "../database/seeders/mod.rs"]
pub mod seeders;
```

Laravel 会自动发现所有编译进 crate 的 `#[seeder]` 函数，因此添加新的填充器只需在 `database/seeders/mod.rs` 中声明其模块即可。请同时重导出填充器函数，以便其他填充器和测试调用：

```rust
// database/seeders/mod.rs
mod posts;
mod roles;

pub use posts::posts;
pub use roles::roles;
```

<a name="using-model-factories"></a>
### 使用模型工厂

手动编写几十条记录的字段值很快就会变得繁琐。你可以在填充器中使用[模型工厂](factories.md)生成逼真的测试数据。例如，下面这个填充器创建十位用户，每位用户附带五篇已发布的文章：

```rust
// database/seeders/posts.rs
use laravel::db::seeder;

use crate::models::{Post, User};

#[seeder]
pub async fn posts() -> laravel::Result<()> {
    User::factory()
        .count(10)
        .has(User::posts, Post::factory().published().count(5))
        .create()
        .await?;

    Ok(())
}
```

如果需要填充数千行且不需要返回模型实例，请对工厂调用 [`insert`](factories.md#inserting-many-rows) 代替 `create`，它会以批量语句写入数据，而不是每条记录执行一次插入。

<a name="calling-additional-seeders"></a>
### 调用其他填充器

随着填充数据增多，可以将其拆分为职责单一的填充器函数，然后在默认的 `database` 填充器中按顺序调用它们：

```rust
#[seeder(default, without_events)]
pub async fn database() -> laravel::Result<()> {
    roles().await?;
    posts().await?;
    comments().await?;

    Ok(())
}
```

在单次 `db:seed` 运行期间，每个填充器最多只会执行一次，即使被多个其他填充器调用也是如此。这意味着填充器可以放心地调用它所依赖的填充器，而不用担心产生重复数据。例如，`comments` 调用了 `super::posts()`，这样单独运行 `db:seed comments` 时也能确保有文章可供评论：

```rust
// database/seeders/comments.rs
use laravel::db::seeder;

use crate::models::{Comment, Post, User};

#[seeder]
pub async fn comments() -> laravel::Result<()> {
    super::posts().await?;

    let users = User::all().await?;
    let posts = Post::all().await?;

    Comment::factory()
        .count(300)
        .recycle(&users)
        .recycle(&posts)
        .insert()
        .await?;

    Ok(())
}
```

如果你需要一个能传入不同参数并多次运行的可复用辅助函数（例如创建两个规模不同的团队），请编写普通的 `async fn`（不要加 `#[seeder]`）并在填充器中调用它。

<a name="muting-model-events"></a>
### 静默模型事件

在填充开发数据时，你通常不希望触发发送欢迎邮件等模型事件副作用。在 `#[seeder(without_events)]` 中加上 `without_events`，会为该填充器及其调用的所有填充器静默[模型事件](models.md#muting-events)，从而不会触发 `Created<User>` 等监听器：

```rust
// database/seeders/users.rs
use laravel::db::seeder;

use crate::models::User;

#[seeder(without_events)]
pub async fn users() -> laravel::Result<()> {
    User::factory().count(50).create().await?;

    Ok(())
}
```

模型钩子（Hooks）仍会正常执行，因此在 `creating` 钩子中填充的字段（如 slug）依然会被设置。默认的 `database` 填充器已开箱启用 `without_events`。

<a name="seeders-you-can-run-again"></a>
### 可重复运行的填充器

连续两次运行默认填充器会在 `email` 列的唯一索引上报错，因为测试用户已经存在。在本地开发中，运行 `migrate:fresh --seed` 从空库开始即可避免此问题。对于打算在生产环境运行的填充器（例如添加默认角色），请使用 [`first_or_create`](models.md#finding-or-creating-models)、`update_or_create` 或 `upsert`（如上面的 `roles` 填充器）将其编写为幂等的。

将工厂传给 `first_or_create` 时，请记得在工厂属性中也包含用于查找的列：

```rust
User::first_or_create(
    User::email.eq("test@example.com"),
    create!(User::factory() { name: "Test User", email: "test@example.com" }),
)
.await?;
```

如果不覆盖工厂中的 `email`，每次运行都会生成一个随机邮箱地址并插入重复用户。

应用在处理请求之前就必须依赖的基础参考数据，应当放在[数据库迁移](migrations.md)中，这样在每次部署时每个数据库只会执行一次。

<a name="running-seeders"></a>
## 运行填充器

运行 `db:seed` 执行默认填充器，或传入填充器名称仅运行指定填充器：

```shell
laravel db:seed
laravel db:seed posts
```

`db:seed` 会打印每个已完成的填充器及其耗时：

```text
◆ roles  2.1ms
◆ posts  118.0ms
◆ comments  41.6ms
◆ database  163.2ms
◆ Database seeded.
```

Laravel 会将每次 `db:seed` 调用包裹在单个事务中，因此如果任意填充器失败，所有变更都会干净回滚。在 MySQL 和 MariaDB 上，`TRUNCATE` 或 `CREATE TABLE` 等语句会触发隐式提交，因此它们之前插入的行会被保留。

如果外键约束导致插入顺序难以安排，请将操作包裹在 [`without_foreign_key_constraints`](schema.md#turning-foreign-key-checks-off) 中（在 PostgreSQL 上，仅对使用 `.deferrable()` 定义的外键生效）。

<a name="seeding-after-migrating"></a>
### 迁移后立即填充

若要在一条命令中重建并填充开发数据库，请向 `migrate:fresh` 传入 `--seed`（或传入 `--seeder=posts` 运行指定填充器）。`migrate` 命令也支持相同的选项：

```shell
laravel migrate:fresh --seed
laravel migrate:fresh --seeder=posts
```

<a name="choosing-a-connection"></a>
### 选择数据库连接

除非使用 `--database` 指定其他连接，否则填充器默认在默认连接上运行。命令运行期间，该连接会自动成为默认连接，因此模型和查询都会自动指向它：

```shell
laravel db:seed --database=reporting
```

<a name="forcing-seeding-production"></a>
### 在生产环境强制运行填充器

由于数据填充可能会修改或覆盖数据，`db:seed` 在生产环境下会要求确认。在部署脚本中请传入 `--force` 以跳过确认提示：

```shell
./app db:seed roles --force
```

<a name="seeding-in-tests"></a>
## 在测试中使用填充器

关于如何在测试套件中运行填充器（针对单个测试、每个测试前或每个测试数据库运行一次），请参阅[测试指南中的数据填充一节](testing.md#seeding-the-database)。
