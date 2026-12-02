#!/usr/bin/env node
/**
 * 为 Linux / 信创目标生成 nFPM 配置（.deb + .rpm）。
 *
 * nFPM 在这里只跑在 x86_64 的打包 job 上：它是纯 Go 程序，能读取任意架构已经
 * 构建好的运行目录并产出对应架构的包。这样 arm64 / loong64 的 runner 只需要
 * 产出 tar.gz，不需要额外安装 Go 工具链。
 *
 * 架构名遵循 nFPM 的 GOARCH 口径，它会自动映射：
 *   amd64   → deb:amd64   / rpm:x86_64
 *   arm64   → deb:arm64   / rpm:aarch64（鲲鹏、飞腾）
 *   loong64 → deb:loong64 / rpm:loongarch64（龙芯）
 *
 * 用法：
 *   node scripts/ci/nfpm-config.mjs --target=linux-arm64 --version=0.8.0 \
 *     --stage=dist/release/stage-linux-arm64 --out=dist/release/nfpm-linux-arm64.yaml
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const ARCH = {
  'linux-x64': 'amd64',
  'linux-arm64': 'arm64',
  'linux-loong64': 'loong64',
};

function getArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const target = getArg('target');
const arch = ARCH[target];
if (!arch) throw new Error(`--target 必须是 ${Object.keys(ARCH).join(' / ')} 之一，收到：${target}`);

const version = getArg('version');
if (!/^\d+\.\d+\.\d+/.test(version || '')) throw new Error(`--version 必须是不带 v 的语义化版本，收到：${version}`);

const stage = resolve(getArg('stage', ''));
if (!existsSync(stage)) throw new Error(`--stage 目录不存在：${stage}`);

const configPath = resolve(getArg('out', join(ROOT, 'dist/release/nfpm.yaml')));
mkdirSync(dirname(configPath), { recursive: true });

const workDir = dirname(configPath);
const unitPath = join(workDir, `openlearn-next-${target}.service`);
const postinstPath = join(workDir, `openlearn-next-${target}.postinst`);

const unit = `[Unit]
Description=OpenLearn Next (${target})
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/openlearn-next
Environment=NODE_ENV=production
Environment=PORT=9000
Environment=OPENLEARN_DATA_DIR=/var/lib/openlearn-next
Environment=OPENLEARN_DB_PATH=/var/lib/openlearn-next/educational_os.db
Environment=OPENLEARN_PLUGINS_DIR=/var/lib/openlearn-next/plugins
Environment=OPENLEARN_UPLOADS_DIR=/var/lib/openlearn-next/uploads
# 生产密钥通过 EnvironmentFile 注入，不写进包内：
#   ENCRYPTION_KEY=...
#   OPENLEARN_ADMIN_PASSWORD=...
#   OPENLEARN_TEACHER_PASSWORD=...
EnvironmentFile=-/etc/openlearn-next.env
ExecStart=/opt/openlearn-next/runtime/node /opt/openlearn-next/dist/server.cjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
`;

const postinst = `#!/bin/sh
set -e
install -d -m 0750 /var/lib/openlearn-next/plugins /var/lib/openlearn-next/uploads /var/log/openlearn-next
chmod 0755 /opt/openlearn-next/start.sh /opt/openlearn-next/openlearn-next /opt/openlearn-next/runtime/node
ln -sf /opt/openlearn-next/openlearn-next /usr/bin/openlearn-next
ln -sf /opt/openlearn-next/start.sh /usr/bin/openlearn-next-server
if command -v systemctl >/dev/null 2>&1; then
  systemctl daemon-reload || true
fi
# 不自动 enable：先让管理员填好 /etc/openlearn-next.env。
exit 0
`;

writeFileSync(unitPath, unit, 'utf8');
writeFileSync(postinstPath, postinst, { encoding: 'utf8', mode: 0o755 });

const config = `# 由 scripts/ci/nfpm-config.mjs 生成；请勿手工编辑。
name: openlearn-next
arch: ${arch}
platform: linux
version: ${version}
section: utils
priority: optional
vendor: OpenLearn Team
maintainer: OpenLearn Team <opensource@example.invalid>
description: OpenLearn Next - plugin-driven educational OS / LMS (${target})
homepage: https://github.com/aymwoo/OpenLearn-Next-V2
license: MIT
contents:
  - src: ${stage}/
    dst: /opt/openlearn-next
    type: tree
  - src: ${unitPath}
    dst: /usr/lib/systemd/system/openlearn-next.service
  - src: ${postinstPath}
    dst: /usr/share/doc/openlearn-next/postinstall.sh
scripts:
  postinstall: ${postinstPath}
overrides:
  deb:
    depends:
      - ca-certificates
  rpm:
    depends:
      - ca-certificates
`;

writeFileSync(configPath, config, 'utf8');
console.log(`[nfpm] ${configPath} (arch=${arch}, version=${version})`);
