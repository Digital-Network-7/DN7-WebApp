import { useState, useSyncExternalStore, type ClipboardEvent } from 'react'
import { Pencil, Plus, RefreshCw, SquareTerminal, Trash2 } from 'lucide-react'
import { ApiProblem } from '../api/client'
import type { Session } from '../api/models'
import { describe } from '../api/problems'
import { Busy, Dialog, IconButton, Problem } from '../ui/common'
import { useLocale } from '../ui/locale'
import {
  commandLength,
  maxCommand,
  maxSnippets,
  problem,
  safeLine,
  type Destination,
  type Draft,
  type Snippet,
} from './model'
import { useLibrary } from './useLibrary'
import './snippets.css'

type Actions = ReturnType<typeof useLibrary>
interface Props {
  session: Session
  dismiss: () => void
  target?: Destination
  signOut: (expired: boolean) => void
}

function DestinationLabel({ target }: { target: Destination }) {
  const { t } = useLocale()
  return (
    <section className="snippet-target">
      <span>
        <SquareTerminal size={16} />
        {t('当前终端', 'Current terminal')}
      </span>
      <bdi>{target.title}</bdi>
      <code dir="ltr">{target.subtitle}</code>
    </section>
  )
}

function Collection({ actions, target }: { actions: Actions; target?: Destination }) {
  const { t } = useLocale()
  const [query, setQuery] = useState('')
  const { items, busy, go, reload, review } = actions
  const rows = items?.filter((item) => item.name.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <>
      <div className="snippet-tools">
        <input
          type="search"
          aria-label={t('搜索指令名称', 'Search snippet names')}
          placeholder={t('搜索指令名称', 'Search snippet names')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <IconButton
          label={t('刷新快捷指令', 'Refresh snippets')}
          action={() => void reload()}
          disabled={Boolean(busy)}
        >
          {busy ? <Busy /> : <RefreshCw size={16} />}
        </IconButton>
      </div>
      <div
        className="snippet-body"
        role="region"
        tabIndex={0}
        aria-label={t('个人指令库', 'Personal library')}
        aria-busy={Boolean(busy)}
      >
        {target ? (
          <DestinationLabel target={target} />
        ) : (
          <p className="hint">
            {t(
              '从已连接终端的工具栏选择快捷指令，核对后即可粘贴。',
              'Use Paste snippet in a connected terminal to review text before pasting.',
            )}
          </p>
        )}
        {rows?.length === 0 && (
          <p className="snippet-empty">
            {items?.length
              ? t('没有匹配的指令。', 'No matching snippets.')
              : t('还没有快捷指令。', 'Your library is empty.')}
          </p>
        )}
        <ul className="snippet-list">
          {rows?.map((item) => (
            <li key={item.id}>
              <div>
                <strong>
                  <bdi>{item.name}</bdi>
                </strong>
                <code dir="ltr">{item.command}</code>
              </div>
              <IconButton
                label={t('编辑指令 ', 'Edit snippet ') + item.name}
                action={() => go({ kind: 'edit', item })}
                disabled={Boolean(busy)}
              >
                <Pencil size={15} />
              </IconButton>
              <IconButton
                label={t('删除指令 ', 'Delete snippet ') + item.name}
                action={() => go({ kind: 'delete', item })}
                disabled={Boolean(busy)}
              >
                <Trash2 size={15} />
              </IconButton>
              {target && (
                <button
                  className="secondary"
                  disabled={Boolean(busy)}
                  onClick={() => review(item, target)}
                  aria-label={t('预览指令 ', 'Review snippet ') + item.name}
                >
                  {t('预览', 'Review')}
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
      <footer>
        <span>{items && items.length + ' / ' + maxSnippets}</span>
        <button
          className="primary"
          disabled={Boolean(busy) || !items || items.length >= maxSnippets}
          onClick={() => go({ kind: 'edit' })}
        >
          <Plus size={16} />
          {t('新建指令', 'New snippet')}
        </button>
      </footer>
    </>
  )
}

function Editor({ actions, item }: { actions: Actions; item?: Snippet }) {
  const { t } = useLocale()
  const [draft, setDraft] = useState<Draft>({
    name: item?.name ?? '',
    command: item?.command ?? '',
  })
  const [rejected, setRejected] = useState(false)
  const issue = problem(draft)
  const locked = Boolean(actions.busy)
  function change(key: keyof Draft, value: string) {
    setRejected(false)
    setDraft((previous) => ({ ...previous, [key]: value }))
  }
  function paste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!safeLine(e.clipboardData.getData('text/plain'))) {
      e.preventDefault()
      setRejected(true)
    }
  }
  const attrs = {
    onPaste: paste,
    disabled: locked,
    autoComplete: 'off',
    autoCapitalize: 'off',
    autoCorrect: 'off',
    spellCheck: false,
  }
  return (
    <>
      <div className="snippet-body">
        <p className="hint">
          {t(
            '指令以可读文本保存在服务器。请勿保存密码、密钥或令牌。',
            'The server stores readable text. Keep passwords, keys and tokens out of snippets.',
          )}
        </p>
        <label>
          {t('指令名称', 'Snippet name')}
          <textarea
            rows={1}
            {...attrs}
            value={draft.name}
            onChange={(e) => change('name', e.target.value)}
          />
        </label>
        <label>
          {t('单行内容', 'Single-line text')}
          <textarea
            rows={4}
            {...attrs}
            dir="ltr"
            className="snippet-command"
            value={draft.command}
            onChange={(e) => change('command', e.target.value)}
          />
        </label>
        <span className="hint">
          {commandLength(draft.command)} / {maxCommand} UTF-8 {t('字节', 'bytes')}
        </span>
        {rejected || issue === 'hidden' ? (
          <Problem>
            {t(
              '仅支持单行可见文本。请移除换行、控制和隐藏字符。',
              'Use one visible line. Remove line breaks, control and hidden characters.',
            )}
          </Problem>
        ) : issue === 'name' && draft.name ? (
          <Problem>{t('请输入 1–80 个字符的名称。', 'Use 1–80 characters for the name.')}</Problem>
        ) : issue === 'command' && draft.command ? (
          <Problem>
            {t('内容不能为空且最多为 2048 字节。', 'Enter up to 2048 bytes of nonblank text.')}
          </Problem>
        ) : null}
      </div>
      <footer>
        <button className="secondary" disabled={locked} onClick={actions.back}>
          {t('取消', 'Cancel')}
        </button>
        <button
          className="primary"
          disabled={locked || rejected || Boolean(issue) || !actions.items}
          onClick={() => actions.update(draft, item)}
        >
          {locked && <Busy />}
          {t('保存指令', 'Save snippet')}
        </button>
      </footer>
    </>
  )
}

function Content({ item }: { item: Snippet }) {
  const { t } = useLocale()
  return (
    <>
      <strong>
        <bdi>{item.name}</bdi>
      </strong>
      <pre dir="ltr" aria-label={t('完整指令', 'Full text')} tabIndex={0}>
        {item.command}
      </pre>
      <span className="hint">
        {commandLength(item.command)} UTF-8 {t('字节', 'bytes')}
      </span>
    </>
  )
}

function Review({
  actions,
  target,
  dismiss,
}: {
  actions: Actions
  target?: Destination
  dismiss: () => void
}) {
  const { t } = useLocale()
  const [confirmed, setConfirmed] = useState(false)
  const { view, go, back } = actions
  if (view.kind !== 'review' && view.kind !== 'expired' && view.kind !== 'paused') return null
  const live = view.kind === 'review' && view.target === target
  function submit() {
    if (!confirmed || view.kind !== 'review' || !live) return
    const result = view.commit()
    if (result === true) dismiss()
    else go({ kind: result === 'paused' ? 'paused' : 'expired', item: view.item })
  }
  return (
    <>
      <div className="snippet-body">
        {target && <DestinationLabel target={target} />}
        <Content item={view.item} />
        {live ? (
          <>
            <p className="hint">
              {t(
                '只发送上方文本，不附加回车。终端内程序可能立即处理输入。预览 30 秒内有效。',
                'Only the text above is sent, without Return. The running program may react immediately. Review expires in 30 seconds.',
              )}
            </p>
            <label className="snippet-ack">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              {t('我已核对目标终端和完整内容', 'I checked the target terminal and full text')}
            </label>
          </>
        ) : view.kind === 'paused' ? (
          <Problem>
            {t(
              '终端输入已暂停，本次指令未发送。请关闭预览，核对终端内容并恢复输入，再重新预览。',
              'Input paused. The snippet was not sent. Close this review, check the terminal and resume input before reviewing again.',
            )}
          </Problem>
        ) : (
          <Problem>
            {t(
              '预览已失效或终端已断开。请检查终端后重新预览。',
              'Review expired or terminal disconnected. Check the terminal before reviewing again.',
            )}
          </Problem>
        )}
      </div>
      <footer>
        <button className="secondary" onClick={back}>
          {t('返回', 'Back')}
        </button>
        <button className="primary" disabled={!live || !confirmed} onClick={submit}>
          {t('仅粘贴文本', 'Paste text only')}
        </button>
      </footer>
    </>
  )
}

export default function SnippetDialog({ session, signOut, target: initialTarget, dismiss }: Props) {
  const { t } = useLocale()
  const actions = useLibrary(session, signOut)
  const target = useSyncExternalStore(
    (notify) => {
      const signal = initialTarget?.signal
      signal?.addEventListener('abort', notify)
      return () => signal?.removeEventListener('abort', notify)
    },
    () => (initialTarget?.signal.aborted ? undefined : initialTarget),
  )
  const { view, busy, back, erase, problem: error } = actions
  const title =
    view.kind === 'list'
      ? t('快捷指令', 'Snippets')
      : view.kind === 'edit'
        ? view.item
          ? t('编辑指令', 'Edit snippet')
          : t('新建指令', 'New snippet')
        : view.kind === 'delete'
          ? t('删除指令', 'Delete snippet')
          : t('粘贴预览', 'Review paste')
  return (
    <Dialog
      key={view.kind}
      title={title}
      dismiss={dismiss}
      locked={busy === 'write'}
      className="snippet-dialog"
    >
      {Boolean(error) && (
        <Problem>
          {actions.uncertain
            ? t(
                '操作结果未确认。返回列表刷新后再继续。',
                'Change unconfirmed. Go back and refresh before continuing.',
              )
            : error instanceof ApiProblem &&
                error.status === 404 &&
                view.kind === 'list' &&
                !actions.items
              ? t('此服务暂未提供快捷指令。', 'This server does not offer snippets.')
              : describe(error, t)}
        </Problem>
      )}
      {view.kind === 'list' ? (
        <Collection actions={actions} target={target} />
      ) : view.kind === 'edit' ? (
        <Editor item={view.item} actions={actions} />
      ) : view.kind === 'delete' ? (
        <>
          <div className="snippet-body">
            <p>
              {t('确认从个人指令库删除以下内容？', 'Remove this text from your personal library?')}
            </p>
            <Content item={view.item} />
          </div>
          <footer>
            <button className="secondary" disabled={Boolean(busy)} onClick={back}>
              {t('取消', 'Cancel')}
            </button>
            <button
              className="danger"
              disabled={Boolean(busy) || !actions.items}
              onClick={() => erase(view.item)}
            >
              {busy && <Busy />}
              {t('确认删除', 'Confirm deletion')}
            </button>
          </footer>
        </>
      ) : (
        <Review actions={actions} target={target} dismiss={dismiss} />
      )}
    </Dialog>
  )
}
