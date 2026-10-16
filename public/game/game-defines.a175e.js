'use strict'
const gt =
  typeof globalThis === 'object' ? globalThis : typeof window === 'object' ? window : global
gt.PLATFORM = 'h5'
gt.SUB_PLATFORM = ''
gt.ENV = 'Prod'
gt.APPID = 'wx0840558555a454ed'
gt.CDN = 'https://xxz-xyzw-res.hortorgames.com'
gt.SERVER = 'https://xxz-xyzw.hortorgames.com'
gt.GAME_NAME = '肝王之王'
gt.GAME_ID = 'xyzw_mix'
// ★ 这里只是「兜底静态值」：boot.js 启动时会用 manifest（login/manifest?platform=hortor&version=0.1.0-androidh5）
//   下发的 codeVersion 覆盖 GAME_VERSION/CODE_VERSION，manifest 拉取失败时才回落到本文件的值。
//   因此每周五游戏更新后，若发现版本偏旧，先确认 manifest 请求是否成功；修改本值仅在需要更新兜底时进行。
gt.GAME_VERSION = '2.50.3-wx'
gt.CODE_VERSION = '2.50.3'
gt.COMMIT_ID = ''
gt.CONFIG_COMMIT_ID = ''
gt.RESOURCES_COMMIT_ID = ''
gt.DOWNLOAD_URL = ''
gt.CDNS = ['https://xxz-xyzw-res.hortorgames.com', 'https://xxz-xyzw-alires.hortorgames.com']
gt.VERSION_POSTFIX = ''
gt.BATTLE_OSS_URL = 'https://xxz-xyzw-service-battle.hortorgames.com'
