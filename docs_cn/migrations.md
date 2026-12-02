# 数据库：迁移

- [简介](#introduction)
- [生成迁移](#generating-migrations)
- [迁移结构](#migration-structure)
    - [框架内置表](#framework-tables)
    - [修改已运行过的迁移](#changing-a-migration-that-has-run)
    - [在事务之外运行迁移](#running-a-migration-without-a-transaction)
    - [兼容多种数据库](#supporting-several-databases)
- [运行迁移](#running-migrations)
    - [自动创建缺失的数据库](#creating-a-missing-database)
    - [查看已运行的迁移](#checking-which-migrations-have-run)
    - [重建数据库](#rebuilding-the-database)
    - [指定数据库连接](#choosing-a-connection)
    - [在生产环境运行迁移](#running-migrations-in-production)
- [注册迁移](#registering-migrations)
    - [新增迁移后重新编译](#rebuilding-after-adding-a-migration)
    - [扩展包迁移](#package-migrations)
- [压缩迁移（Squashing）](#squashing-migrations)
- [测试](#testing)

<a name="introduction"></a>
## 简介

数据库迁移就像是数据库的版本控制。它让团队成员可以用代码定义表结构并共享变更。如果你曾经不得不提醒队友“拉取代码后记得在本地数据库手动加一列”，那迁移正是为了解决这个痛点。

每个迁移都是 `database/migrations` 下的一个 Rust 文件，使用[表结构构造器](schema.md)或 SQL 修改数据库结构。Laravel 会在 `migrations` 表中记录每条已运行的迁移，因此 `migrate` 命令只会执行目标数据库尚未运行过的迁移。迁移会直接编译进应用的二进制文件中，因此部署到服务器后无需源码文件即可运行。

<a name="generating-migrations"></a>
## 生成迁移

可以使用 `make:migration` 命令生成迁移文件。它会在 `database/migrations` 中创建一个以当前 UTC 时间开头的文件，确保迁移按创建顺序依次执行：

```shell
laravel make:migration create_posts_table
```

`make:migration` 会根据迁移名称推断目标表和操作类型。诸如 `create_posts_table` 或 `create_posts` 的名称会生成带 `id` 和时间戳的新建 `posts` 表脚手架；而 `add_slug_to_posts_table` 等名称则会提取最后一个 `_to_`、`_from_` 或 `_in_` 之后的表名，生成 `alter("posts", ..)` 代码块。

如果无法从名称推断出表名，生成的迁移将是一个空模板。你也可以通过 `--create=posts`（新建表）或 `--table=posts`（修改现有表）显式指定表名。

<a name="migration-structure"></a>
## 迁移结构

每个迁移文件都定义一个公开的 `migrate` 函数，Laravel 会在每个数据库上执行一次。例如，下面这个迁移使用[表结构构造器](schema.md)创建 `posts` 表，并自动生成适配 PostgreSQL、MySQL、MariaDB 或 SQLite 的 SQL：

```rust
// database/migrations/2026_10_27_143000_create_posts_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("posts", |table| {
            table.id();
            table.foreign_id("user_id").constrained().cascade_on_delete();
            table.string("title");
            table.timestamp("published_at").nullable();
            table.timestamps();

            table.index(["user_id", "published_at"]);
        })
        .await
}
```

要查看表蓝图上所有可用的列类型、索引和约束，请参阅[表结构构造器](schema.md)指南。迁移中也可以使用与应用其他部分相同的[查询 API](database.md#raw-queries)（例如运行 `db::query!` 回填新列的数据）。由于 `migrate` 在应用上下文中运行，`config()` 和容器服务同样可用。

当 `migrate` 接收 `&mut AnyTransaction<'_>` 时，Laravel 会将你的迁移操作以及向 `migrations` 表写入记录的操作包裹在同一个事务中。在 PostgreSQL 和 SQLite 上，失败的迁移会干净回滚而不会留下残缺的表结构变更，你可以修复文件后重新运行 `migrate`。任何在迁移所属连接上执行的查询都会自动加入该事务。

MySQL 和 MariaDB 在执行 `CREATE TABLE` 等 DDL 语句时会触发隐式提交，因此在这两个引擎上迁移失败可能会保留前面已经执行的语句。为了避免在 MySQL 和 MariaDB 上出现只执行了一半的迁移，建议每个迁移文件只变更一张表。

<a name="framework-tables"></a>
### 框架内置表

Laravel 的部分数据库驱动将数据存储在极少改动的基础表中，例如 `database` 缓存驱动的 `cache` 表或 `database` 队列驱动的 `jobs` 表。你无需手抄每个驱动的表结构，只需创建一个仅包含对应宏的迁移文件即可：

```rust
// database/migrations/0001_01_01_000001_create_cache_table.rs
laravel::cache::tables!();
```

| 宏 | 创建的表 |
| --- | --- |
| `laravel::cache::tables!()` | [缓存存储](cache.md#the-database-store)的 `cache` 和 `cache_locks` 表 |
| `laravel::feature::table!()` | [功能开关存储](feature-flags.md#the-features-table)的 `features` 表 |
| `laravel::queue::tables!()` | [队列](queues.md#the-jobs-table)的 `jobs`、`failed_jobs`、`job_batches` 和 `job_batch_jobs` 表 |
| `laravel::session::table!()` | [Session 驱动](session.md#the-database-session-table)的 `sessions` 表 |
| `laravel::workflow::tables!()` | [工作流存储](workflows.md#the-workflow-tables)的五张 `workflow_*` 表 |

每个宏都会定义迁移的 `migrate` 函数并在事务中运行。如果日后需要修改其中某张表（如重命名或加列），可以将宏展开为对应指南展示的迁移代码并编辑。已经运行过的迁移不会再次运行，因此对现有表的修改请放在新的迁移文件中。

<a name="changing-a-migration-that-has-run"></a>
### 修改已运行过的迁移

Laravel 的迁移采用“只进不退（Forward-only）”的设计：没有 `down` 函数或回滚命令。在生产环境中回滚表结构变更往往风险极高，因为删除表或列可能会导致线上数据丢失；因此，在已上线的应用中修改或撤销先前的迁移，应当通过编写新的前向迁移（例如删除之前新增的列）来完成：

```rust
// database/migrations/2026_11_02_090000_drop_posts_published_at.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .alter("posts", |table| {
            table.drop_column("published_at");
        })
        .await
}
```

Laravel 按文件名（不含 `.rs`）追踪每条迁移。一旦某条迁移已经在共享或生产环境中运行过，切勿再编辑或重命名它：编辑过的迁移不会重新运行，而重命名的迁移则会被当作新迁移再运行一次。

> [!NOTE]
> 在应用尚未正式上线（或新迁移尚未部署）的本地开发期间，你可以直接修改表原有的迁移文件，然后运行 [`migrate:fresh`](#rebuilding-the-database) 从头重建本地数据库。

<a name="running-a-migration-without-a-transaction"></a>
### 在事务之外运行迁移

有些语句无法在事务内部执行（例如 PostgreSQL 的 [`online`](schema.md#changing-large-tables) 并发建索引），而大规模数据回填往往需要分批提交，而不是长期占用一个大事务。若要退出自动事务包裹，请将参数类型改为 `&AnyConnection` 而非 `&mut AnyTransaction<'_>`：

```rust
// database/migrations/2026_10_27_160000_index_posts_slug.rs
use laravel::db::AnyConnection;

pub async fn migrate(db: &AnyConnection) -> laravel::Result<()> {
    // 失败的并发索引构建会留下无效索引，重试前先将其删除。
    db.query("DROP INDEX CONCURRENTLY IF EXISTS posts_slug_index").statement().await?;

    db.schema()
        .alter("posts", |table| {
            table.index("slug").online();
        })
        .await?;

    Ok(())
}
```

每条语句都会立即提交，当 `migrate` 返回 `Ok(())` 时，Laravel 才会记录该迁移已完成。如果非事务迁移在中途失败，已运行的语句会保留生效，下次运行 `migrate` 时会从头重新执行该文件，因此请务必将此类迁移编写为幂等的（如上面使用的 `IF EXISTS`）。

<a name="supporting-several-databases"></a>
### 兼容多种数据库

虽然大多数应用只针对单一数据库引擎，但扩展包提供的迁移往往需要在应用使用的任意数据库上运行。表结构构造器会自动为你翻译可移植的表结构定义，而原生 SQL 则会按原样发送。当迁移确实需要编写特定于引擎的 SQL 时，可以按 `tx.driver()` 分支处理：

```rust
// database/migrations/2026_10_28_090000_index_published_posts.rs
use laravel::db::{AnyTransaction, Driver};

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    // MySQL 和 MariaDB 不支持部分索引，因此索引所有行...
    let sql = match tx.driver() {
        Driver::Postgres | Driver::Sqlite => {
            "CREATE INDEX posts_published_at_index ON posts (published_at) WHERE published_at IS NOT NULL"
        }
        Driver::MySql | Driver::MariaDb => {
            "CREATE INDEX posts_published_at_index ON posts (published_at)"
        }
    };

    tx.query(sql).statement().await?;

    Ok(())
}
```

<a name="running-migrations"></a>
## 运行迁移

要运行所有尚未执行过的迁移，请使用 `migrate` 命令：

```shell
laravel migrate
```

`migrate` 会在首次运行时创建 `migrations` 表，然后按文件名顺序依次执行待处理的迁移。如果某条迁移失败，`migrate` 会立即停止并打印数据库错误以及出错的 SQL；在此之前的迁移会保持已应用状态，修复失败的迁移后再次运行 `migrate` 即可继续执行剩余部分。

<a name="creating-a-missing-database"></a>
### 自动创建缺失的数据库

在新机器上，你的配置可能指向一个尚未创建的数据库。在 PostgreSQL、MySQL 和 MariaDB 上，`migrate` 和 `migrate:fresh` 会主动提示是否自动创建它；传入 `--force` 可跳过提示直接创建（配置的数据库用户必须具备建库权限）。

SQLite 则会在连接 URL 以 `?mode=rwc` 结尾时自动创建数据库文件，详见[数据库指南](database.md#sqlite)。

<a name="checking-which-migrations-have-run"></a>
### 查看已运行的迁移

`migrate:status` 会列出所有迁移及其运行状态。每次运行 `migrate` 执行的一批迁移会共享同一个批次号（Batch）：

```text
Migration                                  Batch  Status
2026_09_01_120000_create_audits_table      1      ran, not registered
2026_10_20_090000_create_teams_table       1      ran
2026_10_21_110000_add_team_to_users               pending, out of order
2026_10_27_143000_create_posts_table       2      ran
2026_10_28_101500_create_comments_table           pending
```

`pending, out of order` 表示一条待运行的迁移其时间戳早于已运行的某条迁移（例如从其他分支合并过来的迁移），`migrate` 依然会执行它。`ran, not registered` 则表示数据库中记录了该迁移，但当前应用中已找不到对应文件（通常是因为文件被重命名或删除）。

[压缩迁移](#squashing-migrations)后，已合并到 schema 转储文件中的迁移不再有对应的 `.rs` 文件。`migrate:status` 不会把它们逐条列在列表中，而是在下方用一行统计说明，例如 `42 migrations are squashed into the schema dump.`。

<a name="rebuilding-the-database"></a>
### 重建数据库

在本地开发期间，你可能希望从零重建数据库。`migrate:fresh` 命令会删除数据库中的所有表和视图，然后从头运行全部迁移：

```shell
laravel migrate:fresh
```

`migrate:fresh` 会删除库中的所有表（包括在 Laravel 迁移之外创建的表），因此切勿在与其他应用共享的数据库上运行它。在 PostgreSQL 上，它还会删除搜索路径所属 schema 中的函数、存储过程、自定义类型（含枚举）、域和序列，同时保留已安装的扩展（如 `citext`）及其对象。

如果希望在重建后立即填充测试数据，可以传入 `--seed` 运行[默认填充器](seeding.md)，或传入 `--seeder=posts` 运行指定填充器：

```shell
laravel migrate:fresh --seed
```

<a name="choosing-a-connection"></a>
### 指定数据库连接

除非为 `migrate`、`migrate:fresh` 或 `migrate:status` 传入 `--database` 参数，否则迁移默认在默认连接上运行。该连接在命令运行期间也会成为默认连接，因此迁移内部的原生 `db::query!` 调用同样会自动作用于它：

```shell
laravel migrate --database reporting
```

<a name="running-migrations-in-production"></a>
### 在生产环境运行迁移

由于迁移可能会修改或删除生产数据，当 `APP_ENV` 为 `production` 或未设置时，`migrate` 和 `migrate:fresh` 都会要求确认。在部署脚本中请传入 `--force` 以跳过确认提示（在服务器上请直接调用编译后的二进制文件，而非 `laravel` CLI）：

```shell
./app migrate --force
```

跨多台服务器部署时，请仅在单台服务器或单个部署步骤中运行 `migrate`。由于 `migrate` 不获取分布式锁，多个实例并发执行可能会导致两台服务器同时运行同一条迁移。

> [!NOTE]
> 在 [Laravel Cloud](https://laravel.com/cloud) 上部署时，部署命令每次部署只会自动运行一次，因此你无需自行协调。

<a name="registering-migrations"></a>
## 注册迁移

新应用已在 `src/app.rs` 中注册了 `database/migrations` 目录，因此你在其中添加的每条迁移都会自动运行：

```rust
use laravel::Application;
use laravel::foundation::ApplicationBuilder;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_migrations(laravel::db::migrations!("database/migrations"))
        // ...
}
```

`migrations!` 宏会在编译期读取该目录，并将其中所有 `.rs` 文件直接内嵌进去。它不会扫描子目录，因此请将所有迁移文件直接放在 `database/migrations` 目录下。

<a name="rebuilding-after-adding-a-migration"></a>
### 新增迁移后重新编译

编辑已有迁移时 Cargo 会自动重新编译，但它无法自动感知新增或删除的文件。应用根目录的 `build.rs` 会指示 Cargo 监听迁移目录：

```rust
// build.rs
fn main() {
    println!("cargo::rerun-if-changed=database/migrations");
}
```

如果你将迁移移动到了其他目录，请同步更新 `src/app.rs` 和 `build.rs` 中的路径。

<a name="package-migrations"></a>
### 扩展包迁移

扩展包可以自带迁移，并在其[服务提供者](packages.md#service-providers)的 `register` 方法中注册。Laravel 会将扩展包迁移与应用自身迁移按文件名顺序一并执行：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    app.migrations().add(laravel::db::migrations!("database/migrations"));
}
```

路径相对于扩展包的 `Cargo.toml` 解析，且扩展包同样需要一个监听 `database/migrations` 的 `build.rs`，详见[扩展包开发指南](packages.md#migrations)。

<a name="squashing-migrations"></a>
## 压缩迁移（Squashing）

随着应用不断迭代，你可能会积累上百个迁移文件，导致每个新数据库（包括测试数据库）都要从头执行数百次迁移。此时可以使用 `schema:dump` 命令将历史迁移“压缩（Squash）”为单个 SQL 文件：

```shell
laravel schema:dump

# 导出当前数据库 schema 并清理所有现有迁移文件...
laravel schema:dump --prune
```

运行该命令后，Laravel 会在 `database/schema` 目录下生成一个以数据库连接命名的 schema 文件，例如 `database/schema/postgres-schema.sql`。该文件包含数据库的表、索引和其他对象定义，以及 `migrations` 表中已记录的行。传入 `--path` 可写入其他位置，传入 `--without-migration-data` 则只导出表结构而不包含 `migrations` 表数据。

传入 `--prune` 会删除 `database/migrations` 中的 `.rs` 迁移文件，同时保留扩展包的迁移不动。

当你在尚未记录任何迁移的空库上运行 `migrate` 时，Laravel 会先执行对应连接的 schema 文件中的 SQL 语句，然后再运行自转储以来新增的迁移。`migrate:fresh` 在删表后也会执行相同流程。你可以传入 `--schema-path` 加载指定文件，或传入 `--schema-only` 仅加载 schema 而不运行待处理迁移：

```shell
laravel migrate:fresh --schema-path=database/schema/archive-schema.sql
```

新应用会将 `database/schema` 连同迁移一并内嵌到编译后的二进制文件中，因此即使在清理迁移后，仅运行二进制文件的服务器也能从零构建新数据库。这两个目录都在 `src/app.rs` 中注册并在 `build.rs` 中监听：

```rust
// src/app.rs
pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_migrations(laravel::db::migrations!("database/migrations"))
        .with_schema(laravel::db::schema!("database/schema"))
        // ...
}

// build.rs
fn main() {
    println!("cargo::rerun-if-changed=database/migrations");
    println!("cargo::rerun-if-changed=database/schema");
}
```

如果某个连接没有内嵌的 schema 文件，Laravel 会改为从磁盘读取 `database/schema/<connection>-schema.sql`。

如果应用的测试使用了与本地开发不同的数据库连接，请也为该连接导出一份 schema 文件，以便测试能够基于它构建数据库：

```shell
laravel schema:dump
laravel schema:dump --database=testing --prune
```

请将生成的 schema 文件提交到版本控制中，方便团队其他成员快速初始化数据库结构。

> [!WARNING]
> 迁移压缩支持 PostgreSQL、MySQL、MariaDB 和 SQLite，且依赖对应数据库的命令行客户端（`pg_dump` 与 `psql`、`mysqldump` 与 `mysql` 或 `sqlite3`）。请在任何需要导出或加载 schema 的机器（包括 CI 和生产服务器）上安装对应客户端。内存型 SQLite 测试数据库会直接加载 schema 文件，无需命令行客户端。

<a name="testing"></a>
## 测试

若要在每个测试运行前自动执行迁移，请在构建测试应用时调用 [`refresh_database`](testing.md#refreshing-the-database)。Laravel 会缓存迁移后的表结构，并在任意迁移文件发生修改时重新运行迁移。如果你已经[压缩了迁移](#squashing-migrations)，Laravel 会先加载 schema 文件，再运行其后新增的迁移。
