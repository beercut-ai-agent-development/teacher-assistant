// The suite runs the app compiled as the phone runs it, React Compiler included (jest.config.js).
// That proves a screen's render pure only while the compiler does compile the screen: one it skips
// (it cannot lower a `try … finally`, for one) runs uncompiled here and on the phone alike, until a
// change or a newer compiler compiles it and caches what its render reads. The chat screen reads the
// most shared state (`lib/chatDraft`), so it must stay compiled.
//
// The check reads the screen jest itself loaded, after the mocks the flow tests load it with, not a
// separate Babel run of jest.config.js's options: if jest stops applying that transform (a newer
// jest-expo whose transform key no longer matches ours, say), the flows run uncompiled and this fails.
import 'expo-router/testing-library'

import ChatScreen from '@/app/(app)/index'

it('the chat screen jest loads is compiled by the React Compiler, so the flow tests run it as the phone does', () => {
  expect(String(ChatScreen)).toMatch(/^function ChatScreen\(\)\s*\{\s*var \$\s*=\s*\(0,\s*_compilerRuntime\.c\)\(\d+\)/)
})
