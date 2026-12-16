const fs = require('fs');
const path = require('path');
const { IOSConfig, withXcodeProject } = require('expo/config-plugins');

const FILE = 'OSIntents.swift';

/** Puts native/OSIntents.swift in the app's own target, where iOS looks for Siri and Shortcuts actions. */
module.exports = (config) => withXcodeProject(config, (mod) => {
  const { projectRoot, platformProjectRoot, projectName } = mod.modRequest;
  fs.copyFileSync(path.join(projectRoot, 'native', FILE), path.join(platformProjectRoot, projectName, FILE));
  const filepath = `${projectName}/${FILE}`;
  if (!mod.modResults.hasFile(filepath)) {
    mod.modResults = IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath, groupName: projectName, project: mod.modResults });
  }
  return mod;
});
