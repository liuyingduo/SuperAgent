// 用本机的固定证书重新签名（没有该证书时保持 ad-hoc）。
// ad-hoc 签名的「身份」是每次构建都变的指纹，macOS 会把重装后的玄枢当成新应用，
// 辅助功能 / 麦克风 / 屏幕录制授权随之失效；固定证书签名后授权可以跨版本保留。
// 证书只存在本机钥匙串里：security find-identity -p codesigning 可查看。
const { execFileSync } = require('child_process')
const { join } = require('path')

exports.default = async function afterSign(ctx) {
  if (ctx.electronPlatformName !== 'darwin') return
  const id = process.env.XS_SIGN_IDENTITY || 'Xuanshu Local Signing'
  let found = ''
  try {
    found = execFileSync('security', ['find-identity', '-p', 'codesigning']).toString()
  } catch {
    /* 忽略 */
  }
  if (!found.includes(`"${id}"`)) {
    console.log(`  • 未找到签名证书「${id}」，保持 ad-hoc 签名（重装后需要重新授权）`)
    return
  }
  const app = join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`)
  const ent = join(ctx.packager.info.projectDir, 'build', 'entitlements.mac.plist')
  const sign = (path, extra = []) => execFileSync('codesign', ['--force', '--sign', id, ...extra, path], { stdio: 'pipe' })
  // 先签 Resources 里的辅助程序，再整体签名（顺序反了会破坏应用的封印）
  const hand = join(app, 'Contents', 'Resources', 'bin', 'xs-hand')
  try {
    sign(hand, ['--identifier', 'com.xuanshu.superagent.hand'])
  } catch {
    /* 没有辅助程序时跳过 */
  }
  sign(app, ['--deep', '--entitlements', ent])
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  console.log(`  • 已用「${id}」重新签名`)
}
