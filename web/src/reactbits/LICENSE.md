# React Bits

The components in this folder are vendored as source from React Bits,
https://github.com/DavidHDev/react-bits, through its public registry
(`https://reactbits.dev/r/<Name>-TS-CSS.json`); `ShinyText` was written out by hand after the
published component. Local changes are marked in the code with
"Added for this project". They are used only as part of this application.

Vendored here, each in its own folder with its CSS:

| Component | Used for |
| --- | --- |
| `Aurora` | the sign-in background, in the palette's mint and sky |
| `BlurText` | the sign-in headline and the landing headline, once per view |
| `ClickSpark` | «Подтвердить публикацию» |
| `CountUp` | the counters of the working screens |
| `Orb` | the assistant: the landing's hero, the thinking orb, a fresh reply's settling mark |
| `ShinyText` | «Составляю ответ…» while a reply is in flight |
| `SpotlightCard` | the landing's three action cards and the two demo roles on sign-in |

Global class names of `Orb` and `SpotlightCard` carry an `rb-` prefix (a local change). `Orb` also takes `onFail`, called when WebGL will not draw after all (a local change). `Orb` also takes `body`: the ring is filled with a glass sphere of aurora ribbons flowing in the palette's colours (`sphereBody` in the fragment shader, after the project's earlier AuroraOrb), with breathing; a local change.

The licence of React Bits, copied from the repository:

---

MIT + Commons Clause License Condition v1.0

Copyright (c) 2026 David Haz

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, and distribute the Software **as part of an application, website, or product**, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

## Commons Clause Restriction

You may use this Software, including for any commercial purpose, **so long as you do not sell, sublicense, or redistribute the components themselves-whether alone, in a bundle, or as a ported version.**

The same restriction covers the React Bits tools (Background Studio, Texture Lab, Shape Magic, Center Stage, Sound Lab and any tools added later) and the sounds in the sound library. **You may not sell, sublicense, or redistribute the tools or the sounds themselves, or offer the tools or a substantially similar copy of them as a hosted service-whether alone, in a bundle, or as a ported version.**

What you make with the tools is yours to use. You can use exported code, images, videos, and audio files in any personal or commercial application, website, or product, including paid ones. **You may not sell or redistribute the exports on their own, either individually or as the product itself, such as a sound, texture, background, or template pack.**

## No Warranty

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
