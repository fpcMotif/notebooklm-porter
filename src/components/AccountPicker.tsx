import { RefreshIcon } from './icons'

interface AccountPickerProps {
  settings: {
    readonly nblmAuthuser: number
    readonly accounts: ReadonlyArray<{ readonly authuser: number; readonly email: string }>
  }
  controlsDisabled: boolean
  discoverBusy: boolean
  onSelectAccount: (authuser: number) => void
  onFindAccounts: () => void
}

export function AccountPicker({
  settings,
  controlsDisabled,
  discoverBusy,
  onSelectAccount,
  onFindAccounts,
}: AccountPickerProps) {
  const hasAccounts = settings.accounts.length > 0

  return (
    <div class="flex min-w-0 items-center gap-1">
      {hasAccounts && (
        <select
          aria-label="NotebookLM account"
          class="select select-ghost h-7 min-w-0 max-w-44 pl-2 text-[13px]"
          value={settings.nblmAuthuser}
          disabled={controlsDisabled}
          onChange={(e) => onSelectAccount(Number(e.currentTarget.value))}
        >
          {settings.accounts.map((account) => (
            <option key={account.authuser} value={account.authuser}>
              {account.email}
            </option>
          ))}
        </select>
      )}
      {hasAccounts ? (
        <button
          type="button"
          class="btn-icon btn-icon-sm"
          aria-label={discoverBusy ? 'Finding accounts…' : 'Find accounts'}
          disabled={controlsDisabled}
          onClick={onFindAccounts}
        >
          {discoverBusy ? <span class="spinner" /> : <RefreshIcon />}
        </button>
      ) : (
        <button
          type="button"
          class="btn btn-outline btn-sm"
          disabled={controlsDisabled}
          onClick={onFindAccounts}
        >
          {discoverBusy ? <span class="spinner" /> : <RefreshIcon size={12} />}
          {discoverBusy ? 'Finding accounts…' : 'Find accounts'}
        </button>
      )}
    </div>
  )
}
