# 文件存储

- [简介](#introduction)
- [配置](#configuration)
    - [公开磁盘](#the-public-disk)
    - [Laravel Cloud 对象存储](#laravel-cloud-object-storage)
    - [兼容 S3 的磁盘](#s3-compatible-disks)
    - [透读磁盘（Read-through disks）](#read-through-disks)
- [获取磁盘实例](#obtaining-disk-instances)
    - [按需构建磁盘](#on-demand-disks)
- [检索文件](#retrieving-files)
    - [下载文件](#downloading-files)
    - [文件 URL](#file-urls)
    - [临时 URL](#temporary-urls)
    - [文件元数据](#file-metadata)
- [存储文件](#storing-files)
    - [流式传输大文件](#streaming-large-files)
    - [复制与移动文件](#copying-and-moving-files)
    - [文件上传](#file-uploads)
- [删除文件](#deleting-files)
- [目录操作](#directories)
- [测试](#testing)

<a name="introduction"></a>
## 简介

应用需要存储各种文件：用户头像、生成的发票以及每晚导出的报表。`laravel::storage` 模块在本地文件系统、[Laravel Cloud 对象存储](#laravel-cloud-object-storage)和兼容 S3 的对象存储之间提供了统一的 API，因此无论文件保存在本地还是云端，你的读写代码都完全一致。

<a name="configuration"></a>
## 配置

文件保存在命名磁盘上，每个磁盘映射到本地目录或兼容 S3 的存储桶。`FILESYSTEM_DISK` 环境变量用于选择 `laravel::storage` 中顶层函数所使用的默认磁盘。Laravel 开箱配置了三个磁盘：

| 磁盘 | 位置 | 访问方式 |
| --- | --- | --- |
| `local` | `storage/app/private`（默认磁盘）。 | 你的处理函数以及[临时 URL](#temporary-urls)。 |
| `public` | `storage/app/public`。 | 可从 `/storage` 公开下载。 |
| `s3` | 通过 `AWS_*` 变量配置的存储桶。 | 由你的存储桶策略控制。 |

大多数应用只需要这些内置磁盘。要添加另一个磁盘，请创建一个 `src/config/filesystems.rs` [配置文件](configuration.md#config-files)，从 `Filesystems::from_env` 开始并注册你的磁盘。本地磁盘根目录会相对于应用的根目录解析：

```rust
// src/config/filesystems.rs
use laravel::config::filesystems::{Filesystems, LocalDisk};
use laravel::config::{self, Env};

#[config::section]
fn filesystems(env: &Env) -> Filesystems {
    let mut filesystems = Filesystems::from_env(env);

    filesystems.add_disk("documents", LocalDisk::new("storage/app/documents"));

    filesystems
}
```

在 `src/config/mod.rs` 中注册该模块：

```rust
mod filesystems;
```

<a name="the-public-disk"></a>
### 公开磁盘

`public` 磁盘用于存储旨在公开访问的文件，例如用户头像。Laravel 会直接通过 `/storage` 提供其中的文件，因此存储在 `avatars/1.png` 的文件可通过 `https://example.com/storage/avatars/1.png` 访问。

自定义本地磁盘在分配挂载路径之前不会通过 HTTP 提供服务。仅指定挂载路径时，文件只能通过[临时 URL](#temporary-urls) 下载；链式调用 `.public()` 则同时允许直接公开下载：

```rust
filesystems.add_disk(
    "images",
    LocalDisk::new("storage/app/images").mount("/images").public(),
);

filesystems.add_disk(
    "documents",
    LocalDisk::new("storage/app/documents").mount("/documents"),
);
```

使用此配置后，存储在 `images` 磁盘 `banners/hero.png` 的文件会公开提供在 `https://example.com/images/banners/hero.png`，而 `documents` 磁盘上的文件只能通过 `/documents` 下的签名[临时 URL](#temporary-urls) 访问。

如果你的某条应用路由与磁盘挂载路径相同，你的路由将优先匹配。

<a name="laravel-cloud-object-storage"></a>
### Laravel Cloud 对象存储

部署到 [Laravel Cloud](https://laravel.com/cloud) 时，请将上传和生成的文件存储在 [Laravel Cloud 对象存储](https://laravel.com/cloud/docs/resources/object-storage)桶中，而不要存储在本地文件系统中，因为容器磁盘在每次部署时都会重置且不会在实例间共享。Laravel Cloud 对象存储开箱即用，无需额外的 Cargo 特性或 AWS SDK 依赖。

当你在 Laravel Cloud 控制面板中将存储桶附加到环境时，Laravel 会自动以你选择的磁盘名称注册它。这会替换任何同名的内置磁盘（例如 `local` 或 `public`），因此你的应用可以在开发时继续使用本地磁盘，并在生产环境中切换到 Cloud 存储桶而无需修改代码。如果你在控制面板中将某个存储桶设为环境的默认磁盘，顶层的 `laravel::storage` 调用会自动指向该存储桶。

存储桶的可见性适用于其中的所有文件。公开存储桶中的文件拥有从存储桶公开域名提供的[公开 URL](#file-urls)，而私有存储桶中的文件只能通过签名的[临时 URL](#temporary-urls)（有效期最长七天）访问。如果你的应用同时存储公开文件和私有文件，请将私有存储桶附加为默认磁盘，并附加一个名为 `public` 的公开存储桶。

要从 Laravel Cloud 外部（例如在本地开发期间）连接到 Laravel Cloud 存储桶，请在 `src/config/filesystems.rs` 中使用控制面板里的存储桶名称、端点和访问密钥注册一个 `LaravelCloudDisk`（私有存储桶请省略 `.public_url(..)`）：

```rust
// src/config/filesystems.rs
use laravel::config::filesystems::LaravelCloudDisk;

filesystems.add_disk(
    "avatars",
    LaravelCloudDisk::new(
        "avatars",
        env.get::<String>("CLOUD_BUCKET_ENDPOINT").unwrap_or_default(),
        env.get::<String>("CLOUD_BUCKET_KEY").unwrap_or_default(),
        env.get::<String>("CLOUD_BUCKET_SECRET").unwrap_or_default(),
    )
    .public_url("https://avatars.laravel.cloud"),
);
```

<a name="s3-compatible-disks"></a>
### 兼容 S3 的磁盘

要将文件存储在 Amazon S3 或任何兼容 S3 的对象存储中，请在 `Cargo.toml` 中启用 Laravel 的 `s3` Cargo 特性：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["s3"] }
```

接下来，在 `.env` 文件中设置 `AWS_*` 变量。如果省略访问密钥和密钥串，磁盘会回退到 AWS SDK 的默认凭据链（例如 EC2 或 ECS IAM 角色）：

```ini
FILESYSTEM_DISK=s3

AWS_ACCESS_KEY_ID=your-key
AWS_SECRET_ACCESS_KEY=your-secret
AWS_DEFAULT_REGION=us-east-1
AWS_BUCKET=your-bucket
```

`s3` 磁盘适用于任何兼容 S3 的服务，包括 Cloudflare R2、DigitalOcean Spaces 和 MinIO。将 `AWS_ENDPOINT` 设为你的服务商端点，对于 MinIO 等需要路径风格 URL 的服务商，请启用 `AWS_USE_PATH_STYLE_ENDPOINT`：

```ini
AWS_ENDPOINT=https://objects.example.com
AWS_USE_PATH_STYLE_ENDPOINT=true
AWS_URL=https://cdn.example.com
```

`AWS_URL` 用于设置[公开文件 URL](#file-urls) 的基础 URL（例如 CDN 域名）。你的存储桶策略控制文件是否可公开读取；Laravel 从不修改对象 ACL，因此为私有存储桶生成公开 URL 并不会暴露该文件。

要配置额外的 S3 存储桶，请在 `src/config/filesystems.rs` 中添加一个 `S3Disk`。你可以链式调用 `credentials`、`endpoint`、`path_style` 和 `public_url` 来自定义该磁盘：

```rust
use laravel::config::filesystems::S3Disk;

filesystems.add_disk(
    "documents",
    S3Disk::new("acme-documents", "eu-west-1")
        .credentials(
            env.get::<String>("DOCS_AWS_ACCESS_KEY_ID").unwrap_or_default(),
            env.get::<String>("DOCS_AWS_SECRET_ACCESS_KEY").unwrap_or_default(),
        )
        .endpoint("https://objects.example.com")
        .path_style()
        .public_url("https://documents.example.com"),
);
```

<a name="read-through-disks"></a>
### 透读磁盘（Read-through disks）

当将文件从一个磁盘迁移到另一个磁盘（例如从本地存储迁移到 S3）时，透读磁盘可以让你的应用在过渡期间保持在线。读取会先检查主磁盘，未命中时回退到备用磁盘，而写入始终以主磁盘为目标：

```rust
use laravel::config::filesystems::ReadThroughDisk;

filesystems.add_disk("uploads", ReadThroughDisk::new("s3", "local"));
```

默认情况下，当读取命中备用磁盘时，Laravel 会将文件复制到主磁盘，以便后续读取直接由主磁盘提供服务。如果该提升复制失败，读取仍会成功，除非你链式调用 `.throw_on_promotion_failure()`。要完全禁用自动提升，请链式调用 `.without_promotion()`。

删除文件会同时从两个磁盘中移除它，以免旧副本从备用磁盘重新出现。

<a name="obtaining-disk-instances"></a>
## 获取磁盘实例

`laravel::storage` 中的顶层函数操作你的默认磁盘。例如，下面这个处理函数将 CSV 报表写入默认磁盘：

```rust
use laravel::prelude::*;
use laravel::storage;

pub async fn store() -> laravel::Result<Redirect> {
    storage::put("reports/monthly.csv", "name,total\nTaylor,42\n").await?;

    Ok(Redirect::back())
}
```

要针对特定磁盘操作，请将其名称传给 `storage::disk`，它会返回一个具有相同方法的磁盘句柄：

```rust
storage::disk("s3")?
    .put("reports/monthly.csv", "name,total\nTaylor,42\n")
    .await?;
```

存储函数可以在应用运行的任何地方使用，包括处理函数、控制台命令和队列任务。路径相对于磁盘根目录解析，因此 `local` 磁盘上的 `reports/monthly.csv` 映射到 `storage/app/private/reports/monthly.csv`。以 `/` 开头或包含 `..` 段的路径会被拒绝，并返回 `storage::InvalidPath`。

<a name="on-demand-disks"></a>
### 按需构建磁盘

当你需要一个未在配置中定义的磁盘时（例如传给控制台命令的目录），可以使用 `storage::build` 动态构建一个：

```rust
use laravel::config::filesystems::LocalDisk;
use laravel::storage;

let imports = storage::build(LocalDisk::new("/var/imports"))?;

let orders = imports.get("orders.csv").await?;
```

按需构建的本地磁盘不会注册为 HTTP 挂载点，也无法生成 URL，但仍可用于提供[下载](#downloading-files)。按需构建的 S3 磁盘则可以照常生成公开 URL 和临时 URL。

<a name="retrieving-files"></a>
## 检索文件

使用 `storage::get` 读取文件的字节，或使用 `storage::json` 将 JSON 文件反序列化为任意实现了 `Deserialize` 的类型：

```rust
use laravel::storage;
use serde::Deserialize;

#[derive(Deserialize)]
struct Settings {
    theme: String,
    notifications: bool,
}

let contents = storage::get("reports/monthly.csv").await?;

let settings: Settings = storage::json("settings.json").await?;
```

由于 `get` 和 `json` 会将整个文件缓存在内存中，它们会拒绝大于 8 MiB 的文件并返回 `storage::TooLarge`。对于更大的文件，请使用 `get_with_limit` 提高限制，或使用 `read_stream` 分块流式读取文件：

```rust
use laravel::storage;
use laravel::stream::TryStreamExt;

let contents = storage::get_with_limit("exports/orders.csv", 32 * 1024 * 1024)
    .await?;

let mut file = storage::read_stream("exports/orders.csv").await?;

while let Some(chunk) = file.stream.try_next().await? {
    // Process each chunk of bytes...
}
```

使用 `storage::exists` 或 `storage::missing` 检查文件是否存在：

```rust
if storage::exists("reports/monthly.csv").await? {
    // ...
}
```

读取不存在的文件会返回 `storage::NotFound`。从处理函数中直接返回该错误会生成 `500` 响应，因为缺失内部文件通常意味着存在 bug。当请求指定了文件名时，请将 `NotFound` 转换为 `404`：

```rust
use laravel::prelude::*;
use laravel::storage::{self, Bytes, NotFound};

pub async fn show(Params(name): Params<String>) -> laravel::Result<Bytes> {
    match storage::get(&format!("reports/{name}")).await {
        Err(error) if error.is::<NotFound>() => Err(laravel::abort(404)),
        contents => contents,
    }
}
```

<a name="downloading-files"></a>
### 下载文件

从处理函数返回 `storage::download` 可提示浏览器保存文件。默认情况下，浏览器使用路径中的文件名；链式调用 `.name(..)` 可自定义文件名。要在浏览器中内联显示文件（例如 PDF 或图片），请改用 `storage::response`。如果文件不存在，两者都会返回 `404`：

```rust
use laravel::prelude::*;
use laravel::storage::{self, FileResponse};

use crate::models::User;

pub async fn invoice(
    user: Authenticated<User>,
    Params(id): Params<u64>,
) -> laravel::Result<FileResponse> {
    // Verify that the user is authorized to view this invoice...

    Ok(storage::download(&format!("invoices/{id}.pdf"))?.name("Invoice.pdf"))
}
```

由于下载会经过你的处理函数，你可以对每个请求进行授权检查。对于发票等私有文件，请使用 `download`，而不要暴露公开 URL。

<a name="file-urls"></a>
### 文件 URL

调用 `url` 可获取文件在 `public` 磁盘、标记了 `.public()` 的自定义本地磁盘、公开 Laravel Cloud 存储桶或 S3 磁盘上的公开 URL：

```rust
use laravel::storage;

let url = storage::disk("public")?.url("avatars/1.png").await?;
```

在 `public` 磁盘上，这会返回 `https://example.com/storage/avatars/1.png`。在公开 Laravel Cloud 存储桶上，它返回存储桶公开域名下的 URL。在 S3 磁盘上，如果配置了 `AWS_URL` 则使用它，否则使用存储桶的 URL。

<a name="temporary-urls"></a>
### 临时 URL

要授予对私有文件的限时访问权限，请生成签名的临时 URL：

```rust
use laravel::prelude::*;
use laravel::storage;

let url = storage::temporary_url("invoices/1.pdf", 5.minutes()).await?;
```

在本地磁盘上，Laravel 会使用 `APP_KEY` 对 URL 进行签名，并通过磁盘的[挂载路径](#the-public-disk)提供服务。在 S3 和 Laravel Cloud 上，预签名 URL 会直接将浏览器引导至你的存储桶。

你还可以使用 `temporary_upload_url` 让浏览器直接上传到磁盘（避免在 S3 或 Laravel Cloud 上让视频等大文件经过你的应用服务器），它会返回签名 URL、HTTP 方法以及所需的请求头：

```rust
let upload = storage::temporary_upload_url("incoming/video.mp4", 5.minutes()).await?;

// Send upload.url, upload.method, and upload.headers to the browser...
```

<a name="file-metadata"></a>
### 文件元数据

使用 `size`、`last_modified` 和 `mime_type` 检查单个属性，或使用 `metadata` 在一次调用中检索全部三项：

```rust
use laravel::storage;

let bytes = storage::size("reports/monthly.csv").await?;
let modified = storage::last_modified("reports/monthly.csv").await?;
let mime_type = storage::mime_type("reports/monthly.csv").await?;

let metadata = storage::metadata("reports/monthly.csv").await?;

let size = metadata.size;
let content_type = metadata.content_type;
let last_modified = metadata.last_modified;
```

由于 MIME 类型是根据文件名推断或由存储后端报告的，而不是检查文件字节内容，因此切勿依赖 `mime_type` 进行安全校验。

<a name="storing-files"></a>
## 存储文件

使用 `storage::put` 写入文件，如果该路径已存在文件则会替换它。它接受拥有所有权或借用的字符串以及字节切片。例如，下面代码存储一个 CSV 字符串以及通过 [HTTP 客户端](http-client.md)获取的头像：

```rust
use laravel::http::client;
use laravel::storage;

storage::put("reports/monthly.csv", "name,total\nTaylor,42\n").await?;

let avatar = client::get("https://example.com/avatars/taylor.png")
    .ensure_successful()
    .await?;

storage::put("avatars/1.png", avatar.bytes()).await?;
```

<a name="streaming-large-files"></a>
### 流式传输大文件

`put` 会将整个文件保存在内存中。对于视频或数据库导出等大文件，请使用 `write_stream` 在数据到达时将其分块直接流式写入存储：

```rust
use laravel::http::client;
use laravel::storage;

let export = client::get("https://partner.example.com/exports/orders.csv")
    .stream()
    .await?;

storage::disk("s3")?
    .write_stream("exports/orders.csv", export.chunks())
    .await?;
```

要从存储中分块流式读取文件，请调用 `read_stream`。它的 `stream` 字段会产出文件的字节流，你可以将其直接管道传输到另一个磁盘的 `write_stream`。

<a name="copying-and-moving-files"></a>
### 复制与移动文件

使用 `copy` 和 `move_to` 在同一磁盘内复制或移动文件，或使用 `copy_to_disk` 和 `move_to_disk` 跨磁盘传输文件（`copy_to_disk_as` 和 `move_to_disk_as` 会将文件保存到目标磁盘上的不同路径）：

```rust
use laravel::storage;

storage::copy("reports/annual.pdf", "archive/annual.pdf").await?;

let local = storage::disk("local")?;
let s3 = storage::disk("s3")?;

local.copy_to_disk(&s3, "reports/annual.pdf").await?;

local.move_to_disk_as(&s3, "reports/annual.pdf", "archive/annual.pdf").await?;
```

跨磁盘移动文件会先复制文件，仅在复制成功后才删除原文件。

<a name="file-uploads"></a>
### 文件上传

用户上传的头像和文档等文件会作为[已验证表单](validation.md#files)上的 `UploadedFile` 字段到达。调用 `.store(directory)` 可使用随机生成的文件名和根据文件内容推断的扩展名保存文件。`store` 会返回存储路径，以便你将其持久化到数据库：

```rust
use laravel::http::UploadedFile;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateAvatar {
    #[validate(required, image, max_kilobytes(2048))]
    avatar: UploadedFile,
}

pub async fn update(Valid(form): Valid<UpdateAvatar>) -> laravel::Result<Redirect> {
    let path = form.avatar.store("avatars").disk("public").await?;

    // Save the path on the user...

    Ok(Redirect::back())
}
```

省略 `.disk(..)` 会写入你的默认磁盘。要自行指定文件名，请使用 `store_as`。例如，下面这个处理函数以用户 ID 命名每个头像：

```rust
use laravel::prelude::*;

use crate::models::User;

pub async fn update(
    user: Authenticated<User>,
    Valid(form): Valid<UpdateAvatar>,
) -> laravel::Result<Redirect> {
    let extension = form.avatar.extension().unwrap_or("png");

    form.avatar
        .store_as("avatars", format!("{}.{extension}", user.id))
        .disk("public")
        .await?;

    Ok(Redirect::back())
}
```

`extension()` 检查的是文件内容而非客户端提供的文件名，因此在通过 `image` 验证规则后，它保证是一个有效的图片扩展名（如 `png` 或 `jpg`）。

切勿将 `client_name` 传给 `store_as`，因为用户可以控制该值并可能覆盖其他用户的文件。要了解更多关于检查上传文件的内容，请参阅请求指南的[文件上传](requests.md#files)章节。

<a name="deleting-files"></a>
## 删除文件

使用 `storage::delete` 移除文件。删除不存在的路径会成功返回而不会报错：

```rust
use laravel::storage;

storage::delete("avatars/1.png").await?;
```

<a name="directories"></a>
## 目录操作

使用 `files` 列出目录中的文件，使用 `all_files` 递归包含嵌套子目录中的文件。类似地，`directories` 和 `all_directories` 列出子目录和嵌套子目录。每个方法都返回一个路径流，你可以使用 `try_collect` 收集它：

```rust
use laravel::storage;
use laravel::stream::TryStreamExt;

let reports: Vec<String> = storage::files("reports")?.try_collect().await?;
```

使用 `make_directory` 创建目录及任何缺失的父目录；如果目录已存在，它会成功返回而不会报错。使用 `delete_directory` 删除目录及其全部内容：

```rust
storage::make_directory("reports/2026").await?;

storage::delete_directory("reports/2025").await?;
```

<a name="testing"></a>
## 测试

在测试开始时调用 `storage::fake`，即可在测试期间将任何磁盘（包括 `s3`）替换为隔离的空临时目录：

```rust
use laravel::http::client::Attachment;
use laravel::model::create;
use laravel::storage;
use laravel::testing::prelude::*;

use app::models::User;

#[laravel::test]
async fn users_can_upload_an_avatar(app: Application) -> laravel::Result<()> {
    let disk = storage::fake("public")?;

    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    app.post("/avatar")
        .acting_as(&user)
        .attach("avatar", Attachment::from_path("tests/fixtures/avatar.png"))
        .await
        .assert_redirect();

    disk.assert_exists(&format!("avatars/{}.png", user.id)).await;

    Ok(())
}
```

返回的模拟对象还提供 `assert_missing` 和 `assert_contents`，用于验证文件不存在或精确字节内容。每个测试的模拟对象都隔离在其自己的应用内，因此并发测试绝不会共享文件。你可以在[测试指南](testing.md#making-requests)中了解更多关于构建测试请求的内容。
