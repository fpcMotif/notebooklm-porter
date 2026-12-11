/**
 * Popup-side live Layer implementations — isolated from `layers.ts` so the
 * popup bundle never pulls service-worker modules (Convex, DomTabs, debug,
 * settings, or kv-mirror).
 */
import { Effect, Layer } from 'effect'
import { PorterClient, unwrapPorterReply, type PorterMessage, type PorterReply } from '../messaging'
import { IpcError } from './errors'
import { Tabs, makeTabs } from './services'

const PopupTabsLive = Layer.succeed(Tabs, Tabs.of(makeTabs(browser.tabs)))

export const PorterClientLive = Layer.succeed(
  PorterClient,
  PorterClient.of({
    request: <K extends PorterMessage['type']>(msg: Extract<PorterMessage, { type: K }>) =>
      Effect.gen(function* () {
        const reply = yield* Effect.tryPromise({
          try: () => browser.runtime.sendMessage(msg) as Promise<PorterReply<K>>,
          catch: (cause) => new IpcError({ reason: String(cause) }),
        })
        return yield* unwrapPorterReply(reply)
      }),
  }),
)

/** Everything the popup runtime provides. */
export const PopupLive = Layer.mergeAll(PorterClientLive, PopupTabsLive)
export type PopupServices = PorterClient | Tabs
