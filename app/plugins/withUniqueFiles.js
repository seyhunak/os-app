const { withXcodeProject } = require('expo/config-plugins');

/**
 * The widget's and the share sheet's targets each have an Info.plist, and the library that writes
 * the Xcode project gives both the same entry, which Xcode refuses to open. This gives each group an
 * entry of its own. The plugin listed first runs last, so keep it above expo-widgets and expo-sharing.
 */
module.exports = (config) => withXcodeProject(config, (mod) => {
  const { PBXGroup: groups, PBXFileReference: files } = mod.modResults.hash.project.objects;
  const seen = new Set();
  for (const group of Object.values(groups)) {
    for (const child of group.children ?? []) {
      if (seen.has(child.value) && files[child.value]) {
        const id = mod.modResults.generateUuid();
        files[id] = { ...files[child.value] };
        files[`${id}_comment`] = files[`${child.value}_comment`];
        child.value = id;
      }
      seen.add(child.value);
    }
  }
  return mod;
});
