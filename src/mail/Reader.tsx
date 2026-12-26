import { useCallback, useEffect, useState } from 'react'
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Mail,
  MailOpen,
  Paperclip,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  Trash2,
} from 'lucide-react'
import { ApiProblem } from '../api/client'
import type { Session, SignOut } from '../api/models'
import { Busy, IconButton, Problem } from '../ui/common'
import { useLocale } from '../ui/locale'
import { size } from '../ui/units'
import {
  days,
  folders,
  matchesFolder,
  type Detail,
  type Filter,
  type Folder,
  type Listing,
  type Overview,
  type Removal as Decision,
  type Summary,
} from './schema'
import type { Update } from './api'
import { Removal, RemovalCheck, type RemovalState } from './Removal'
import { explain, useMailTask } from './task'

const inbox: Filter = { folder: 'inbox', query: '' }
const emptySearch = { query: '', since: '', until: '' }
const marks = {
  inbox: Inbox,
  unread: Mail,
  starred: Star,
  all: MailOpen,
  archive: Archive,
  spam: ShieldAlert,
  trash: Trash2,
}
function bytes(n: number) {
  return size(BigInt(n))
}
type Screen = { item: Detail; part: number; removing?: boolean; approval?: Decision }
type Props = {
  session: Session
  signOut: SignOut
  box: Overview
  lock: () => void
  onChange: () => void
  removal: RemovalState
}
export function Reader({ session, signOut, box, lock, onChange, removal }: Props) {
  const { t, lang } = useLocale()
  const names: Record<Folder, string> = {
    inbox: t('收件箱', 'Inbox'),
    unread: t('未读', 'Unread'),
    starred: t('星标', 'Starred'),
    all: t('全部邮件', 'All mail'),
    archive: t('归档', 'Archive'),
    spam: t('垃圾邮件', 'Spam'),
    trash: t('回收站', 'Trash'),
  }
  const [listing, setListing] = useState<Listing>()
  const [history, setHistory] = useState<Filter[]>([inbox])
  const [{ draft }, setSearch] = useState({ applied: emptySearch, draft: emptySearch })
  function edit(field: keyof typeof emptySearch, value: string) {
    setSearch((state) => ({ ...state, draft: { ...state.draft, [field]: value } }))
  }
  const current = history[history.length - 1]!
  const [screen, setScreen] = useState<Screen>()
  const { pending, remember } = removal
  const [dates, setDates] = useState(false)
  const [dateError, setDateError] = useState(false)
  const [notice, setNotice] = useState('')
  const { run, cancel, error, busy } = useMailTask(session, signOut, lock)
  const query = useCallback(
    (stack: Filter[], submitted?: typeof emptySearch) => {
      cancel()
      // Preserve local calendar strings alongside the applied query. Paging
      // and refresh discard unsubmitted edits, including collapsed dates.
      setSearch(({ applied }) => {
        const fields = submitted ?? applied
        return { applied: fields, draft: fields }
      })
      setListing(undefined)
      setHistory(stack)
      setScreen(undefined)
      setDateError(false)
      setNotice('')
      run(
        async (api) => {
          const page = await api.search(stack.at(-1)!)
          if (page.items.length || stack.length === 1) return { page, stack }
          // A mutation in this tab or elsewhere may have emptied several
          // pages. Re-read the applied first page once, without walking back.
          const first = stack[0]!
          return { page: await api.search(first), stack: [first] }
        },
        (result) => {
          setHistory(result.stack)
          setListing(result.page)
        },
      )
    },
    [cancel, run],
  )
  useEffect(() => query([inbox], emptySearch), [query])
  function select(item: Summary) {
    setNotice('')
    setScreen(undefined)
    run(
      (api) => api.open(item.id),
      (detail) => {
        if (detail.message.revision !== item.revision) {
          query(history)
          setNotice(t('列表已更新，请重新选择。', 'List updated. Select the message again.'))
          return
        }
        setScreen({ item: detail, part: 0 })
      },
    )
  }
  function change(item: Summary, action: Update) {
    run(
      (api) => api.update(item, action),
      (result) => {
        if (!matchesFolder(result, current.folder) || result.folder !== item.folder) query(history)
        else {
          setScreen(
            (previous) => previous && { ...previous, item: { ...previous.item, message: result } },
          )
          setListing(
            (previous) =>
              previous && {
                ...previous,
                items: previous.items.map((v) => (v.id === result.id ? result : v)),
              },
          )
        }
        onChange()
      },
    )
  }
  function block(part: number) {
    if (!screen) return
    const message = screen.item.message
    run(
      async (api) => {
        if (part !== 0) return api.part(message, part)
        const first = await api.open(message.id)
        if (first.message.revision !== message.revision)
          throw new ApiProblem('version_conflict', 412)
        return first.text
      },
      (text) => setScreen({ item: { ...screen.item, text }, part }),
    )
  }
  const title = (item: Summary) => item.subject.trim() || t('（无主题）', '(No subject)')
  const attachmentName = (raw: string) => {
    const name = raw.trim()
    return name && name !== '.' && name !== '..' ? name : t('未命名附件', 'Unnamed attachment')
  }
  const item = screen?.item.message
  function received(result: Decision, detail = screen?.item) {
    remember(undefined)
    if (result.state === 'prepared' && detail) {
      setScreen({ item: detail, part: 0, removing: true, approval: result })
      return
    }
    query(history)
    onChange()
    setNotice(
      result.state === 'committed'
        ? t('邮件已移除。', 'Message removed.')
        : t('确认已失效，未执行移除。', 'Approval expired. The message was not removed.'),
    )
  }
  const filter = current.folder
  return (
    <>
      {error != null && <Problem>{explain(error, t)}</Problem>}
      {pending && (
        <RemovalCheck
          pending={pending}
          busy={busy}
          run={run}
          received={received}
          discard={() => {
            remember(undefined)
            query(history)
          }}
        />
      )}
      {notice && (
        <p className="mail-notice" role="status">
          {notice}
        </p>
      )}
      <div className={'mail-grid' + (screen ? ' selected' : '')}>
        <aside className="mail-nav" aria-label={t('邮件分类', 'Folders')}>
          {folders.map((folder) => {
            const Mark = marks[folder]
            return (
              <button
                type="button"
                key={folder}
                disabled={busy}
                aria-current={folder === filter ? 'page' : undefined}
                onClick={() => {
                  query([{ folder, query: '' }], emptySearch)
                  setDates(false)
                }}
              >
                <Mark size={15} />
                {names[folder]}
                {folder === 'inbox' && <span>{box.unread}</span>}
              </button>
            )
          })}
          <div className="mail-quota">
            <meter
              aria-label={t('邮箱使用量', 'Mailbox usage')}
              max={box.quota_bytes}
              value={Math.min(box.used_bytes, box.quota_bytes)}
            />
            <span title={String(box.used_bytes) + ' / ' + String(box.quota_bytes) + ' B'}>
              {bytes(box.used_bytes)} / {bytes(box.quota_bytes)}
            </span>
            {box.used_bytes >= box.quota_bytes && (
              <span>{t('容量已满，暂停收信', 'Storage full. Receipt paused.')}</span>
            )}
          </div>
        </aside>
        <section className="mail-list" aria-label={t('邮件列表', 'Messages')}>
          <form
            className="mail-search"
            onSubmit={(event) => {
              event.preventDefault()
              if (busy) return
              const range = days(draft.since, draft.until)
              if (!range) {
                setDateError(true)
                return
              }
              const fields = { ...draft, query: draft.query.trim() }
              query([{ folder: filter, query: fields.query, ...range }], fields)
            }}
          >
            <div>
              <input
                type="search"
                name="query"
                maxLength={150}
                aria-label={t('发件人或主题', 'Sender or subject')}
                placeholder={t('发件人或主题', 'Sender or subject')}
                value={draft.query}
                onChange={(event) => edit('query', event.target.value)}
              />
              <button
                className="icon"
                type="submit"
                disabled={busy}
                aria-label={t('搜索邮件', 'Search mail')}
              >
                <Search size={16} />
              </button>
              <IconButton
                disabled={busy}
                label={t('刷新邮件', 'Refresh messages')}
                action={() => {
                  query(history)
                  onChange()
                }}
              >
                <RefreshCw size={15} />
              </IconButton>
            </div>
            <button
              type="button"
              className="link"
              onClick={() => setDates(!dates)}
              aria-expanded={dates}
            >
              {t('按日期筛选', 'Filter by date')}
              {current.since !== undefined || current.until !== undefined ? ' •' : ''}
            </button>
            <div className="mail-dates" hidden={!dates}>
              <label>
                {t('从', 'From')}
                <input
                  name="since"
                  type="date"
                  min="1970-01-01"
                  max="9999-12-31"
                  value={draft.since}
                  onChange={(event) => edit('since', event.target.value)}
                />
              </label>
              <label>
                {t('至', 'Through')}
                <input
                  name="until"
                  type="date"
                  min="1970-01-01"
                  max="9999-12-31"
                  value={draft.until}
                  onChange={(event) => edit('until', event.target.value)}
                />
              </label>
              <button className="secondary" type="submit" disabled={busy}>
                {t('应用', 'Apply')}
              </button>
            </div>
            {dateError && (
              <Problem>{t('请输入有效的日期范围。', 'Enter a valid date range.')}</Problem>
            )}
          </form>
          <div className="mail-rows" aria-busy={busy}>
            {listing?.items.map((row) => (
              <button
                type="button"
                key={row.id}
                aria-current={row.id === item?.id ? 'true' : undefined}
                disabled={busy || row.id === pending?.message_id}
                className={row.read ? '' : 'new'}
                onClick={() => select(row)}
              >
                <span>
                  <bdi>{row.sender}</bdi>
                  <time dateTime={new Date(row.arrived_at * 1000).toISOString()}>
                    {new Date(row.arrived_at * 1000).toLocaleDateString(lang, {
                      month: 'numeric',
                      day: 'numeric',
                    })}
                  </time>
                </span>
                <span>
                  {!row.read && <i aria-label={t('未读', 'Unread')} role="img" />}
                  <bdi>{title(row)}</bdi>
                  {row.attachment_count > 0 && (
                    <Paperclip size={13} aria-label={t('含附件', 'Attachments')} />
                  )}
                  {row.starred && (
                    <Star className="mail-star" size={14} aria-label={t('已加星', 'Starred')} />
                  )}
                </span>
              </button>
            ))}
            {listing?.items.length === 0 && (
              <p className="mail-blank">{t('没有符合条件的邮件', 'No matching messages')}</p>
            )}
            {!listing && busy && (
              <div className="mail-blank">
                <Busy />
              </div>
            )}
          </div>
          <div className="mail-pages">
            <IconButton
              label={t('上一页', 'Previous page')}
              disabled={busy || history.length <= 1}
              action={() => query(history.slice(0, -1))}
            >
              <ChevronLeft size={16} />
            </IconButton>
            <span>
              {t('第 ', 'Page ')}
              {history.length}
              {t(' 页', '')}
            </span>
            <IconButton
              label={t('下一页', 'Next page')}
              disabled={busy || !listing?.next_cursor}
              action={() => {
                if (listing?.next_cursor)
                  query([...history, { ...current, after: listing.next_cursor }])
              }}
            >
              <ChevronRight size={16} />
            </IconButton>
          </div>
        </section>
        <section className="mail-body" aria-label={t('邮件内容', 'Message')}>
          {screen && item ? (
            <article key={item.id}>
              <div className="mail-actions">
                <button
                  className="link"
                  type="button"
                  onClick={() => {
                    cancel()
                    setScreen(undefined)
                    query(history)
                    onChange()
                  }}
                >
                  <ChevronLeft size={15} />
                  {t('返回列表', 'Messages')}
                </button>
                {!screen.removing && (
                  <>
                    <button
                      disabled={busy}
                      onClick={() => change(item, { action: 'read', value: !item.read })}
                    >
                      {item.read ? t('标为未读', 'Mark unread') : t('标为已读', 'Mark read')}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => change(item, { action: 'star', value: !item.starred })}
                    >
                      <Star size={13} className={item.starred ? 'mail-star' : ''} />
                      {item.starred ? t('取消星标', 'Unstar') : t('添加星标', 'Star')}
                    </button>
                    {item.folder === 'trash' ? (
                      <>
                        <button disabled={busy} onClick={() => change(item, { action: 'restore' })}>
                          {t('恢复邮件', 'Restore')}
                        </button>
                        <button
                          className="mail-warn"
                          disabled={busy || !!pending}
                          onClick={() => setScreen({ ...screen, removing: true })}
                        >
                          {t('永久移除', 'Remove permanently')}
                        </button>
                      </>
                    ) : (
                      <>
                        {item.folder !== 'inbox' && (
                          <button disabled={busy} onClick={() => change(item, { action: 'inbox' })}>
                            {t('移至收件箱', 'Move to inbox')}
                          </button>
                        )}
                        {item.folder !== 'archive' && (
                          <button
                            disabled={busy}
                            onClick={() => change(item, { action: 'archive' })}
                          >
                            {t('归档邮件', 'Archive message')}
                          </button>
                        )}
                        {item.folder !== 'spam' && (
                          <button disabled={busy} onClick={() => change(item, { action: 'spam' })}>
                            {t('移入垃圾邮件', 'Mark as spam')}
                          </button>
                        )}
                        <button
                          className="mail-warn"
                          disabled={busy}
                          onClick={() => change(item, { action: 'trash' })}
                        >
                          {t('移入回收站', 'Move to trash')}
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
              <h3 dir="auto">{title(item)}</h3>
              <div className="mail-by">
                <bdi>{item.sender}</bdi> · {new Date(item.arrived_at * 1000).toLocaleString(lang)} ·{' '}
                {bytes(item.size)}
              </div>
              {screen.removing ? (
                !pending && (
                  <Removal
                    item={item}
                    status={screen.approval}
                    busy={busy}
                    run={run}
                    received={received}
                    remember={remember}
                    cancel={() => {
                      cancel()
                      select(item)
                    }}
                  />
                )
              ) : (
                <>
                  {screen.item.attachments.map((file, i) => (
                    <div key={i} className="mail-attachment">
                      <Paperclip size={14} />
                      <bdi>{attachmentName(file.filename)}</bdi> · {bytes(file.size)} ·{' '}
                      {t('已隔离', 'Quarantined')}
                    </div>
                  ))}
                  {screen.item.parts > 1 && (
                    <div className="mail-pages">
                      <IconButton
                        label={t('上一段', 'Previous part')}
                        disabled={busy || !screen.part}
                        action={() => block(screen.part - 1)}
                      >
                        <ChevronLeft size={16} />
                      </IconButton>
                      <span>
                        {screen.part + 1} / {screen.item.parts}
                      </span>
                      <IconButton
                        label={t('下一段', 'Next part')}
                        disabled={busy || screen.part + 1 === screen.item.parts}
                        action={() => block(screen.part + 1)}
                      >
                        <ChevronRight size={16} />
                      </IconButton>
                    </div>
                  )}
                  <pre dir="auto">{screen.item.text}</pre>
                </>
              )}
            </article>
          ) : (
            <div className="mail-blank">
              {busy ? (
                <Busy />
              ) : (
                <>
                  <MailOpen size={28} />
                  <p>{t('选择邮件阅读', 'Select a message to read')}</p>
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </>
  )
}
