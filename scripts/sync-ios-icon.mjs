import { copyFile, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

if (process.env.CAPACITOR_PLATFORM_NAME === 'ios') {
  const root = process.env.CAPACITOR_ROOT_DIR
  const config = JSON.parse(process.env.CAPACITOR_CONFIG)
  const catalog = path.resolve(root, config.ios?.path ?? 'ios', 'App/App/Assets.xcassets/AppIcon.appiconset')
  const { images } = JSON.parse(await readFile(path.join(catalog, 'Contents.json'), 'utf8'))
  const primary = images.find(image => image.idiom === 'universal' && image.size === '1024x1024' && !image.appearances)
  if (!primary?.filename || path.basename(primary.filename) !== primary.filename) {
    throw new Error('Expected a universal 1024px iPhone app icon in the Xcode asset catalog.')
  }
  await copyFile(path.join(root, 'assets/icon.png'), path.join(catalog, primary.filename))
  const app = path.resolve(catalog, '../..')
  const splash = path.join(app, 'Assets.xcassets/Splash.imageset')
  const variants = JSON.parse(await readFile(path.join(splash, 'Contents.json'), 'utf8'))
  for (const variant of variants.images) {
    const dark = variant.appearances?.some(item => item.value === 'dark')
    await copyFile(path.join(root, dark ? 'assets/splash-dark.png' : 'assets/splash.png'), path.join(splash, variant.filename))
  }
  const offline = await readFile(path.join(root, 'assets/connection.html'), 'utf8')
  const start = new URL(config.server.url)
  const target = start.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  await writeFile(path.join(app, 'public/connection.html'), offline.replace('__AMIDA_START_URL__', target))
}
