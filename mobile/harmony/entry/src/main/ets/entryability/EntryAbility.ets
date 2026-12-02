import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { window } from '@kit.ArkUI';
import { BusinessError } from '@kit.BasicServicesKit';

const DOMAIN: number = 0x0000;
const TAG: string = 'OpenLearnNext';

export default class EntryAbility extends UIAbility {
  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    hilog.info(DOMAIN, TAG, 'onCreate');
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index', (err: BusinessError) => {
      if (err && err.code) {
        hilog.error(DOMAIN, TAG, 'loadContent 失败: %{public}s', JSON.stringify(err));
        return;
      }
      this.applyWindowOptions(windowStage);
    });
  }

  /**
   * 公开课会连续演示 40 分钟以上，两件事必须做：
   * ① 熄屏 —— 教师手离开平板几分钟就会黑屏；
   * ② 状态栏 —— 全屏展示时状态栏会压住课件顶部的工具栏。
   */
  private applyWindowOptions(windowStage: window.WindowStage): void {
    windowStage.getMainWindow().then((mainWindow: window.Window) => {
      mainWindow.setWindowLayoutFullScreen(true).catch((err: BusinessError) => {
        hilog.warn(DOMAIN, TAG, '全屏设置失败: %{public}s', err.message);
      });
      mainWindow.setWindowKeepScreenOn(true).catch((err: BusinessError) => {
        hilog.warn(DOMAIN, TAG, '常亮设置失败: %{public}s', err.message);
      });
    }).catch((err: BusinessError) => {
      hilog.error(DOMAIN, TAG, '获取主窗口失败: %{public}s', err.message);
    });
  }
}
