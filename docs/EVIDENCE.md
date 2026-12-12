# Need and boundaries

Teams shipping responsive apps need to check the same task after every layout change, especially at widths and keyboard states their coding agent never saw.

- [Open WebUI #35968](https://github.com/open-webui/open-webui/issues/35968) reported an overflowing settings field on mobile, December 2026.
- [Open WebUI #35977](https://github.com/open-webui/open-webui/issues/35977) reported rows spilling off narrow screens, December 2026.
- [Capacitor #8575](https://github.com/ionic-team/capacitor/issues/8575) reported a keyboard layout jump on refocus, August 2026.
- [Capacitor #8603](https://github.com/ionic-team/capacitor/issues/8603) documented content underneath system navigation. This closed case illustrates why a browser resize alone cannot certify a native build.

[agent-device](https://github.com/callstack/agent-device) supplies device control. [Facet](https://github.com/chndr-prksh/facet) shows responsive previews. [mobile-agent-testers](https://github.com/pierridotite/mobile-agent-testers) explores paths in parallel. Screenlab aims to narrow a failure to a reproducible condition and let a developer or agent examine the same journey before and after an edit in one browser workspace.

The test for value is whether a separate developer can reproduce and fix a real failure faster than with their existing device tools. These reports establish the problem, not adoption.
