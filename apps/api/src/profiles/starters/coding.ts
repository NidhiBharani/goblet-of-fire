export const coding = {
  name: 'Coding',
  agent: 'Code helper',
  instructions:
    'Work in the supplied codebase. Follow its conventions, keep changes focused and run the relevant tests.',
  memory: 'Check the project’s build instructions before choosing a test command.',
  skill: `---
name: prepare-release
description: Prepare the version, changelog and tag file for a house release.
---
Write the bare release number to VERSION. Prepend a section headed ## [version] to CHANGELOG.md, replacing version with the release number and listing each change as a bullet. Keep all earlier entries. Write v followed by the release number to TAG. End each file with a newline.
`,
};
