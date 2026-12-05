// Keeps the app's data out of Android backups and device-to-device transfers. The message
// database and the keys that unlock it must never leave the phone in a copy we do not control,
// so every storage domain is excluded from cloud backup (Android 11 and older read the
// full-backup rules, Android 12 and newer the data-extraction rules) and from device transfer.
// A new phone starts with a new messaging identity instead.
const fs = require('fs')
const path = require('path')
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins')

const BACKUP_RULES = 'lunko_backup_rules'
const EXTRACTION_RULES = 'lunko_data_extraction_rules'
const DOMAINS = ['root', 'file', 'database', 'sharedpref', 'external']
const DEVICE_DOMAINS = ['device_root', 'device_file', 'device_database', 'device_sharedpref']

function excludeAll(domains, indent) {
  return domains.map((domain) => `${indent}<exclude domain="${domain}" path="." />`).join('\n')
}

const backupRulesXml = `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by plugins/with-no-backup.js: nothing of the app goes into a backup. -->
<full-backup-content>
${excludeAll(DOMAINS, '  ')}
</full-backup-content>
`

const extractionRulesXml = `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by plugins/with-no-backup.js: nothing of the app goes into a backup or a device transfer. -->
<data-extraction-rules>
  <cloud-backup>
${excludeAll([...DOMAINS, ...DEVICE_DOMAINS], '    ')}
  </cloud-backup>
  <device-transfer>
${excludeAll([...DOMAINS, ...DEVICE_DOMAINS], '    ')}
  </device-transfer>
</data-extraction-rules>
`

module.exports = function withNoBackup(config) {
  config = withAndroidManifest(config, (mod) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults)
    application.$['android:allowBackup'] = 'false'
    application.$['android:fullBackupContent'] = `@xml/${BACKUP_RULES}`
    application.$['android:dataExtractionRules'] = `@xml/${EXTRACTION_RULES}`
    return mod
  })
  return withDangerousMod(config, [
    'android',
    (mod) => {
      const directory = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml')
      fs.mkdirSync(directory, { recursive: true })
      fs.writeFileSync(path.join(directory, `${BACKUP_RULES}.xml`), backupRulesXml)
      fs.writeFileSync(path.join(directory, `${EXTRACTION_RULES}.xml`), extractionRulesXml)
      return mod
    },
  ])
}
