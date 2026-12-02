import { preferences } from '@kit.ArkData';
import { webview } from '@kit.ArkWeb';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

const DOMAIN: number = 0x0000;
const TAG: string = 'OpenLearnNext';
const PREF_NAME: string = 'openlearn';
const KEY_SERVER_URL: string = 'server_url';
const MAX_RETRY: number = 3;
const RETRY_DELAY_MS: number = 3000;

/**
 * 打包时由 scripts/ci/inject-mobile-config.mjs 注入（CI 传 -PserverUrl 等价物）。
 * 留空是默认：公开课现场各校地址不同，写死等于每校一个包。
 */
// BUILD_INJECT_DEFAULT_SERVER_URL_START
const DEFAULT_SERVER_URL: string = '';
// BUILD_INJECT_DEFAULT_SERVER_URL_END

/**
 * 鸿蒙客户端首页：ArkWeb 全屏 + 「服务器地址」面板。
 *
 * 与 Android 壳同一套逻辑，只是用 ArkTS 重写了壳层（页面本身仍是同一份 Web 应用）：
 * 地址可配、加载失败静默重试、返回键交给 WebView 历史、常亮与全屏在 EntryAbility。
 */
@Entry
@Component
struct Index {
  @State serverUrl: string = '';
  @State inputUrl: string = '';
  @State errorText: string = '';
  @State booting: boolean = true;

  private controller: webview.WebviewController = new webview.WebviewController();
  private retryCount: number = 0;

  aboutToAppear(): void {
    this.restore();
  }

  /** 首启流程：读取上次保存的地址；没有就停在设置页。 */
  private async restore(): Promise<void> {
    try {
      const store = await preferences.getPreferences(getContext(this), PREF_NAME);
      const saved = await store.get(KEY_SERVER_URL, DEFAULT_SERVER_URL) as string;
      this.inputUrl = saved;
      this.serverUrl = saved;
    } catch (err) {
      const e = err as BusinessError;
      hilog.error(DOMAIN, TAG, '读取本地配置失败: %{public}s', e.message);
      this.errorText = `读取本地配置失败：${e.message}`;
    } finally {
      this.booting = false;
    }
  }

  private async persist(url: string): Promise<void> {
    try {
      const store = await preferences.getPreferences(getContext(this), PREF_NAME);
      await store.put(KEY_SERVER_URL, url);
      await store.flush();
    } catch (err) {
      const e = err as BusinessError;
      hilog.error(DOMAIN, TAG, '保存服务器地址失败: %{public}s', e.message);
    }
  }

  /**
   * 补协议并做基本校验。没有协议时按主机类型猜：内网 IP / localhost / .local
   * 走 http（教室本地部署几乎都是 http），其余走 https。
   */
  private normalize(raw: string): string {
    const value: string = raw.trim();
    if (value.length === 0) {
      return '';
    }
    if (value.startsWith('http://') || value.startsWith('https://')) {
      return value;
    }
    const hostWithPort: string = value.split('/')[0];
    const host: string = hostWithPort.split(':')[0].toLowerCase();
    const isPrivate: boolean = /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
      || host === 'localhost'
      || host.endsWith('.local')
      || host.endsWith('.lan');
    return (isPrivate ? 'http://' : 'https://') + value;
  }

  private async connect(): Promise<void> {
    const normalized: string = this.normalize(this.inputUrl);
    if (normalized.length === 0) {
      this.errorText = '请输入服务器地址，例如 http://192.168.1.10:3000';
      return;
    }
    this.errorText = '';
    this.inputUrl = normalized;
    await this.persist(normalized);
    this.retryCount = 0;
    // serverUrl 从空变为非空会让 Web 组件重新挂载，等于加载新地址。
    this.serverUrl = normalized;
  }

  /**
   * 主框架加载失败。
   *
   * 课堂上服务器重启、Wi-Fi 抖动都会触发。直接弹「设置服务器」会让教师误以为
   * 地址填错了，所以先静默重试几次，仍失败才退回设置页并说明原因。
   */
  private handleLoadFailure(): void {
    if (this.retryCount < MAX_RETRY) {
      this.retryCount += 1;
      setTimeout(() => {
        if (this.serverUrl.length > 0) {
          try {
            this.controller.refresh();
          } catch (err) {
            const e = err as BusinessError;
            hilog.warn(DOMAIN, TAG, '刷新失败: %{public}s', e.message);
          }
        }
      }, RETRY_DELAY_MS);
      return;
    }
    this.retryCount = 0;
    this.errorText = `打不开 ${this.serverUrl}\n请检查服务器地址、教师机是否已启动服务，以及平板是否与教师机在同一网络。`;
    this.serverUrl = '';
  }

  /** 返回键：有历史就后退（课堂演示常靠返回键回上一页），到底了才退出应用。 */
  onBackPress(): boolean {
    if (this.serverUrl.length === 0) {
      return false;
    }
    try {
      if (this.controller.accessBackward()) {
        this.controller.backward();
        return true;
      }
    } catch (err) {
      const e = err as BusinessError;
      hilog.warn(DOMAIN, TAG, '返回失败: %{public}s', e.message);
    }
    return false;
  }

  @Builder
  LoadingView() {
    Column() {
      LoadingProgress()
        .width(56)
        .height(56)
        .color('#2563EB')
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
    .backgroundColor('#FFFFFF')
  }

  @Builder
  SetupView() {
    Column({ space: 14 }) {
      Text('连接教室服务器')
        .fontSize(26)
        .fontWeight(FontWeight.Bold)
        .fontColor('#0F172A')
        .width('100%')

      Text('输入本机可以访问的平台地址。教室本地部署一般是 http://192.168.x.x:3000，校园网统一部署则是学校给的域名。填写后会被记住，下次直接进入。')
        .fontSize(15)
        .fontColor('#64748B')
        .width('100%')
        .margin({ top: 4 })

      TextInput({ text: this.inputUrl, placeholder: 'http://192.168.1.10:3000' })
        .type(InputType.Normal)
        .height(52)
        .fontSize(17)
        .margin({ top: 18 })
        .onChange((value: string) => {
          this.inputUrl = value;
        })

      Button('连接')
        .width('100%')
        .height(52)
        .fontSize(17)
        .backgroundColor('#2563EB')
        .onClick(() => {
          this.connect();
        })

      if (this.errorText.length > 0) {
        Text(this.errorText)
          .fontSize(14)
          .fontColor('#DC2626')
          .width('100%')
      }

      Text('换教室或换学校时，回到这个页面改地址即可，不用重装。')
        .fontSize(13)
        .fontColor('#64748B')
        .width('100%')
        .margin({ top: 10 })
    }
    .width('100%')
    .height('100%')
    .padding({ left: 40, right: 40, top: 48, bottom: 48 })
    .justifyContent(FlexAlign.Center)
    .backgroundColor('#FFFFFF')
  }

  build() {
    Stack() {
      if (this.booting) {
        this.LoadingView()
      } else if (this.serverUrl.length > 0) {
        Web({ src: this.serverUrl, controller: this.controller })
          .javaScriptAccess(true)
          .domStorageAccess(true)
          .fileAccess(false)
          .mixedMode(MixedMode.Compatibility)
          .zoomAccess(false)
          .mediaPlayGestureAccess(false)
          .onPageEnd(() => {
            this.retryCount = 0;
          })
          .onErrorReceive((event) => {
            if (event !== undefined && event.request.isMainFrame()) {
              hilog.warn(DOMAIN, TAG, '主框架加载失败: %{public}s', this.serverUrl);
              this.handleLoadFailure();
            }
          })
          .width('100%')
          .height('100%')
      } else {
        this.SetupView()
      }
    }
    .width('100%')
    .height('100%')
  }
}
