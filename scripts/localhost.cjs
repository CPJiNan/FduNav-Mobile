const {withAndroidManifest, withDangerousMod} = require('expo/config-plugins')
const {mkdir, writeFile} = require('node:fs/promises')
const {join} = require('node:path')

module.exports = config => withDangerousMod(withAndroidManifest(config, result => {
    result.modResults.manifest.application[0].$['android:networkSecurityConfig'] = '@xml/fdunav_network'
    return result
}), ['android', async result => {
    const dir = join(result.modRequest.platformProjectRoot, 'app/src/main/res/xml')
    await mkdir(dir, {recursive: true})
    await writeFile(join(dir, 'fdunav_network.xml'), `<network-security-config>
    <base-config cleartextTrafficPermitted="false"/>
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">127.0.0.1</domain>
        <domain includeSubdomains="false">localhost</domain>
        <domain includeSubdomains="false">10.0.2.2</domain>
    </domain-config>
</network-security-config>
`)
    return result
}])
