# 数据库部分

## 库里存什么

**只有账号和会话，没有消息。**

消息是端到端加密的：内容在发送方浏览器里加密，服务端只是一个转发的管道，既不留存也解不开。所以：

- 库很小 —— 正常使用下几百 KB，备份几乎零成本；
- 备份的意义主要在**账号**（会话可以重新登录，账号丢了就得重建）；
- 换服务器时，把 `.db` 文件拷过去就行。

## 表结构

| 表 | 用途 | 说明 |
| -- | -- | -- |
| `users` | 账号 | 密码是 bcrypt 哈希；历史明文密码在首次登录时自动升级 |
| `sessions` | 登录令牌 | 每次鉴权刷新 `lastSeenAt`；过期即删 |

完整建表语句见 [`schema.sql`](./schema.sql)。索引两个，都在 `sessions` 上（按用户查、按过期时间清理）。

## 文件构成

SQLite 开的是 WAL 模式，所以运行时你会看到三个文件：

```
habitat.db          主库
habitat.db-wal      预写日志（最近的写入先落这里）
habitat.db-shm      共享内存索引
```

**备份/拷贝时不能只拿 `habitat.db`。** WAL 里可能还有没合并回主库的数据，只拷主库会丢最近的写入。用 `scripts/backup-db.sh`（内部走 SQLite 的 `.backup`，会自动处理），或者停服务后再拷。

## 数据库放在哪

由 `.env` 的 `DB_PATH` 决定：

| 取值 | 落点 |
| -- | -- |
| 留空（默认） | 应用目录内 `data/habitat.db` |
| 绝对路径 | 例如 `/data/habitat/habitat.db` |

阿里云如果挂了数据盘，建议指到数据盘上，这样重装系统或换实例时数据不受影响。

## 初始化

```bash
cd /opt/habitat-relay
node database/init.js                                # 只建表
node database/init.js --user alice --pass '密码'      # 建表 + 建账号
```

**这一步不是必须的** —— 服务启动时自己会建表。它的用处是：

1. 先确认「库能建起来」再启动服务，把问题挡在前面；
2. 顺手建个账号。库里一个用户都没有时，你只能走网页注册，而注册页需要 HTTPS 才能用加密 —— 先用脚本建好账号能省掉一圈折腾。

`init.js` 复用应用的 `src/store.js` 建表，不自己写一份 SQL。这样结构永远和代码一致，不会出现「schema.sql 和实际库不一样」这种漂移。

## 备份

```bash
bash scripts/backup-db.sh                  # → /root/habitat-backup/habitat-YYYY-MM-DD.db
```

脚本用 SQLite 原生的 `.backup` 命令，**不依赖停服务**，WAL 里的数据也会被正确合并进去。建议加进 crontab：

```bash
crontab -e
# 每天凌晨 3 点备份，保留最近 30 天
0 3 * * * bash /opt/habitat-relay/scripts/backup-db.sh >> /var/log/habitat-backup.log 2>&1
```

恢复见 `scripts/restore-db.sh`。

## 迁移到别的库？

没有 ORM，也没有迁移框架 —— 就是 `store.js` 里一段 `CREATE TABLE IF NOT EXISTS` 加一个 `ensureColumn()` 补列函数。要换 PostgreSQL 之类的，改 `src/store.js` 一个文件即可，上层不感知。
