import { HostKeyPanel } from '../hostkeys/HostKeyPanel'
import { sameReview } from '../hostkeys/model'
import { useHostKey } from '../hostkeys/useHostKey'
import type { Destination } from '../snippets/model'
import type { PendingRemoval } from '../mail/Removal'
import { usePlan } from '../account/usePlan'
import { Account } from '../account/Account'
import { MiniLink } from '../account/MiniLinkDialog'
import { Username } from '../account/Username'
import { address, dn7Account, readName, type Profile } from '../account/names'
import { ApiProblem, registrationEnabled } from '../api/client'
import { useFiles } from '../transfer/useFiles'
import { installation, useAgents, type Confirmation, type ListedAgent } from '../agent/useAgents'
import { AgentDialog, ChooseMethod, type AgentAction } from '../agent/Pair'
import { AgentDetails, AgentRows } from '../agent/Device'
import { useTabs, TabList, Terminals } from '../terminal/Tabs'
import { useBindings } from '../terminal/useBindings'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import {
  ChevronDown,
  ChevronRight,
  FolderOpen,
  ArrowDownUp,
  KeyRound,
  Mail,
  Network,
  PanelLeft,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Search,
  Server,
  SquareCode,
  ShieldCheck,
  X,
} from 'lucide-react'
import type { Catalog, Session, SignOut } from '../api/models'
import { describe } from '../api/problems'
import { IconButton, Logo, Problem, Busy } from '../ui/common'
import { useLocale, LanguageButton } from '../ui/locale'
import { Details } from './Details'
import { Editor } from './Editors'
import { useCatalog } from './useCatalog'
import {
  groupDevices,
  kindLabel,
  matchesQuery,
  type Category,
  type Selection,
  type DialogState,
} from './util'

interface Props {
  session: Session
  signOut: SignOut
}
const FileDock = lazy(() => import('../transfer/Dock'))
const empty: Catalog = { devices: [], identities: [] }

function Browser({
  category,
  records,
  agents,
  agentPager,
  checkingEmpty,
  agentId,
  selectAgent,
  stale,
  active,
  create,
  select,
  search,
  close,
  disabled,
}: {
  category: Category
  records: Catalog
  agents: ListedAgent[]
  agentPager: ReturnType<typeof useAgents>['pager']
  checkingEmpty: boolean
  agentId?: string
  selectAgent: (id: string) => void
  stale: boolean
  active: string | undefined
  create: () => void
  select: (target: Selection) => void
  search: RefObject<HTMLInputElement | null>
  close: () => void
  disabled: boolean
}) {
  const { t } = useLocale()
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const isDevice = category === 'devices'
  const title = isDevice ? t('设备', 'Devices') : t('身份', 'Identities')
  const add = isDevice ? t('添加设备', 'Add device') : t('新建身份', 'New identity')
  const text = isDevice
    ? t('搜索设备或地址', 'Search devices or hosts')
    : t('搜索身份或用户名', 'Search identities')
  function toggle(group: string) {
    const next = new Set(collapsed)
    if (next.has(group)) next.delete(group)
    else next.add(group)
    setCollapsed(next)
  }
  const groups = groupDevices(
    records.devices.filter((d) => matchesQuery([d.name, d.host, d.group, ...d.tags], query)),
  )
  const visible = records.identities.filter((i) => matchesQuery([i.name, i.username], query))
  const agentMatches = agents.filter((item) =>
    matchesQuery([item.device_name, item.device_id, item.agent_id, 'Agent'], query),
  )
  const count = records[category].length + (isDevice ? agents.length : 0)
  return (
    <aside className="browser" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <span className="count">{checkingEmpty ? '—' : count}</span>
        <span className="space" />
        <IconButton label={add} className="add" disabled={disabled} action={create}>
          <Plus size={20} />
        </IconButton>
        <IconButton label={t('关闭列表', 'Close list')} className="mobile-only" action={close}>
          <X size={18} />
        </IconButton>
      </header>
      <div className="search">
        <Search size={16} />
        <input
          ref={search}
          aria-label={text}
          type="search"
          placeholder={text}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.preventDefault()
              setQuery('')
            }
          }}
        />
        {!query && <kbd>⌘ K</kbd>}
      </div>
      {isDevice && agentPager && (
        <nav className="agent-pager" aria-label={t('Agent 设备分页', 'Agent pages')}>
          <span>{t('Agent 仅搜索当前批次', 'Agent search covers this page')}</span>
          <button
            className="link"
            disabled={!agentPager.first || agentPager.busy}
            onClick={agentPager.first}
          >
            {t('返回首批', 'First page')}
          </button>
          <button
            className="link"
            disabled={!agentPager.next || agentPager.busy}
            onClick={agentPager.next}
          >
            {t('下一批', 'Next page')}
          </button>
        </nav>
      )}
      <div className="browser-list">
        {!disabled && !count && !checkingEmpty && (
          <p className="list-message">
            {isDevice ? t('暂无设备', 'No devices yet') : t('暂无身份', 'No identities yet')}
          </p>
        )}
        {count > 0 && !(isDevice ? groups.length + agentMatches.length : visible.length) && (
          <div className="list-message">
            {t('没有匹配项', 'No matches')}
            <button className="link" onClick={() => setQuery('')}>
              {t('清除搜索', 'Clear search')}
            </button>
          </div>
        )}
        {isDevice && (
          <AgentRows
            items={agentMatches}
            active={agentId}
            filtering={!!query}
            open={selectAgent}
            stale={stale}
          />
        )}
        {isDevice
          ? groups.map(([group, items]) => {
              const open = !!query || !collapsed.has(group)
              return (
                <div key={group} className="device-group">
                  <button
                    className="branch"
                    disabled={!!query}
                    aria-expanded={open}
                    onClick={() => toggle(group)}
                  >
                    {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <FolderOpen size={16} />
                    <span className="node-label">{group || t('未分组', 'Ungrouped')}</span>
                    <small>{items.length}</small>
                  </button>
                  {open &&
                    items.map((item) => (
                      <button
                        className="node"
                        key={item.id}
                        aria-current={item.id === active ? 'true' : undefined}
                        onClick={() => select({ kind: 'devices', item })}
                      >
                        <Server size={16} />
                        <span className="node-label" title={item.name}>
                          {item.name}
                        </span>
                        <small>SSH</small>
                      </button>
                    ))}
                </div>
              )
            })
          : visible.map((item) => (
              <button
                key={item.id}
                className="node identity-row"
                aria-current={item.id === active ? 'true' : undefined}
                onClick={() => select({ kind: 'identities', item })}
              >
                <KeyRound size={16} />
                <span className="node-label" title={item.name}>
                  {item.name}
                </span>
                <small>{kindLabel(item.kind, t)}</small>
              </button>
            ))}
      </div>
    </aside>
  )
}

function Empty({ category, create }: { category: Category; create: () => void }) {
  const { t } = useLocale()
  const devices = category === 'devices'
  return (
    <div className="empty">
      <div className="empty-icon">{devices ? <Server size={29} /> : <KeyRound size={29} />}</div>
      <h1>
        {devices
          ? t('添加第一台设备', 'Add your first device')
          : t('创建第一个 SSH 身份', 'Create your first SSH identity')}
      </h1>
      <p>
        {devices
          ? t(
              '保存主机地址，使用分组和标签整理设备。',
              'Save hosts and organize them with groups and tags.',
            )
          : t(
              '为设备复用用户名和认证方式。',
              'Reuse a username and authentication method across devices.',
            )}
      </p>
      <button className="primary" onClick={create}>
        <Plus size={17} />
        {devices ? t('添加设备', 'Add device') : t('新建身份', 'New identity')}
      </button>
    </div>
  )
}

const NetworkDialog = lazy(() => import('../networks/Networks'))
const Auxiliary = lazy(() => import('../account/AuxiliaryDialog'))
const InboxDialog = lazy(() => import('../mail/Mail'))
const SnippetDialog = lazy(() => import('../snippets/SnippetDialog'))
export function Workspace({ session, signOut }: Props) {
  const [library, setLibrary] = useState<{ target?: Destination } | null>(null)
  const { t } = useLocale()
  const { snapshot, refreshing, error, refresh, commit } = useCatalog(session, signOut)
  const agents = useAgents(session, signOut)
  const [auxiliaryOpen, setAuxiliaryOpen] = useState(false)
  const [miniOpen, setMiniOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [networksOpen, setNetworksOpen] = useState(false)
  const [inboxOpen, setInboxOpen] = useState<'rail' | 'account'>()
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval>()
  const [email, setEmail] = useState(session.user.email)
  const latestName = useRef<Pick<Profile, 'revision' | 'name'> | null>(null)
  const acceptName = useCallback(({ revision, name }: Profile) => {
    // A visibility refresh may have read both the name and login before a
    // rename, then delivered its final response after the confirmed write.
    const last = latestName.current
    if (last && (revision < last.revision || (revision === last.revision && name !== last.name)))
      return false
    latestName.current = { revision, name }
    setEmail(address(name))
    return true
  }, [])
  const [username, setUsername] = useState<Profile | 'edit' | null>(null)
  const canRename = registrationEnabled() && dn7Account(email)
  const accountSession = useMemo(
    () =>
      email === session.user.email ? session : { ...session, user: { ...session.user, email } },
    [email, session],
  )
  const refreshAddress = useCallback(
    async (signal?: AbortSignal) => {
      const current = await readName(session, signal)
      signal?.throwIfAborted()
      if (!acceptName(current)) throw new ApiProblem('version_conflict', 412)
    },
    [session, acceptName],
  )
  useEffect(() => {
    if (!registrationEnabled() || !dn7Account(session.user.email)) return
    let request: AbortController | null = null
    async function update(prompt: boolean) {
      request?.abort()
      const next = new AbortController()
      request = next
      try {
        const profile = await readName(session, next.signal)
        if (next.signal.aborted || !acceptName(profile)) return
        if (prompt && profile.suggest_name && !document.querySelector('dialog[open]'))
          setUsername(profile)
      } catch (error) {
        if (!next.signal.aborted && error instanceof ApiProblem && error.isExpired) signOut(true)
      }
    }
    void update(true)
    const visible = () => {
      if (!document.hidden) void update(false)
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      request?.abort()
      document.removeEventListener('visibilitychange', visible)
    }
  }, [session, signOut, acceptName])
  const { plan, verified } = usePlan(session, accountOpen, signOut)
  const [agentModal, setAgentModal] = useState<AgentAction | 'choose' | null>(null)
  const [agentId, setAgentId] = useState<string>()
  const records = snapshot ?? empty
  const [category, setCategory] = useState<Category>('devices')
  const [selected, setSelected] = useState<Partial<Record<Category, string>>>({})
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [sidebar, setSidebar] = useState(() => !window.matchMedia('(max-width: 740px)').matches)
  const search = useRef<HTMLInputElement>(null)
  const isDevice = category === 'devices'
  const d = records.devices.find((d) => d.id === selected.devices) ?? records.devices[0]
  const checkingEmpty = isDevice && !d && !!agents.snapshot.checkingEmpty
  const agent = isDevice
    ? (agents.snapshot.items.find((item) => item.device_id === agentId) ??
      (!d ? agents.snapshot.items[0] : undefined))
    : undefined
  const i = records.identities.find((i) => i.id === selected.identities) ?? records.identities[0]
  const target: Selection | null = isDevice
    ? d
      ? { kind: 'devices', item: d }
      : null
    : i
      ? { kind: 'identities', item: i }
      : null
  const tabs = useTabs()
  const bindings = useBindings(session, snapshot, signOut)
  const candidate = isDevice && d ? bindings.candidate(d) : undefined
  const files = useFiles(session, snapshot, signOut)
  const ssh = tabs.items.find((tab) => tab.id === tabs.active)
  const fileDevice = ssh?.deviceId ?? (isDevice && !agent ? d?.id : undefined)
  const inspected =
    fileDevice && !refreshing && !error
      ? records.devices.find((item) => item.id === fileDevice)
      : undefined
  const identity = inspected && records.identities.find((item) => item.id === inspected.identity_id)
  const { invalidateDevice } = tabs
  const { queue } = files
  const block = useCallback(
    (id: string) => {
      invalidateDevice(id)
      queue.invalidateDevice(id)
    },
    [invalidateDevice, queue],
  )
  const hostKey = useHostKey(session, inspected, identity, signOut, refresh, block)
  const approved =
    hostKey.permits &&
    (!ssh ||
      (ssh.approval &&
        ssh.approval.device_version === inspected?.version &&
        ssh.approval.identity_version === identity?.version &&
        ssh.identityId === identity?.id &&
        sameReview(ssh.review, hostKey.snapshot?.key)))
  const access = fileDevice && approved ? files.state.links.get(fileDevice) : undefined
  const activeFiles = files.state.jobs.filter((job) => job.active).length
  const modalOpen =
    hostKey.dialog ||
    library !== null ||
    accountOpen ||
    auxiliaryOpen ||
    miniOpen ||
    networksOpen ||
    inboxOpen !== undefined ||
    username !== null ||
    dialog !== null ||
    agentModal !== null
  const currentLabel =
    agent?.device_name ??
    target?.item.name ??
    (isDevice ? t('设备', 'Devices') : t('身份', 'Identities'))
  const tabTitle = (
    <>
      {isDevice ? <Server size={16} /> : <KeyRound size={16} />}
      <span>{currentLabel}</span>
    </>
  )

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (modalOpen || (event.target instanceof Element && event.target.closest('dialog'))) return
      if (event.ctrlKey && event.target instanceof HTMLElement && event.target.closest('.xterm'))
        return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSidebar(true)
        requestAnimationFrame(() => search.current?.focus())
      } else if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        window.matchMedia('(max-width: 740px)').matches
      ) {
        setSidebar(false)
      }
    }
    function adapt(event: MediaQueryListEvent) {
      setSidebar(!event.matches)
    }
    const viewport = window.matchMedia('(max-width: 740px)')
    window.addEventListener('keydown', shortcut)
    viewport.addEventListener('change', adapt)
    return () => {
      window.removeEventListener('keydown', shortcut)
      viewport.removeEventListener('change', adapt)
    }
  }, [modalOpen])

  function selectAgent(id: string) {
    tabs.focus(null)
    setCategory('devices')
    setAgentId(id)
    if (window.matchMedia('(max-width: 740px)').matches) setSidebar(false)
  }
  function agentComplete(confirmed?: Confirmation) {
    setAgentModal(null)
    if (confirmed && 'binding' in confirmed) selectAgent(confirmed.binding.device_id)
    void agents.refresh(confirmed)
  }
  function navigate(record: Selection) {
    tabs.focus(null)
    if (record.kind === 'devices') setAgentId(undefined)
    setCategory(record.kind)
    setSelected((previous) => ({ ...previous, [record.kind]: record.item.id }))
    if (window.matchMedia('(max-width: 740px)').matches) setSidebar(false)
  }
  function saved(record: Selection, removed: boolean) {
    commit(record, removed)
    if (!removed) navigate(record)
    setDialog(null)
  }
  function changeView(view: Category) {
    tabs.focus(null)
    setCategory(view)
    setSidebar(true)
  }
  function create() {
    if (isDevice && agents.snapshot.enabled && !agents.stale) {
      setAgentModal('choose')
      return
    }
    setDialog(isDevice ? { action: 'save-device' } : { action: 'save-identity' })
  }
  return (
    <div className={'workspace ' + (sidebar ? 'expanded' : 'compact')}>
      <nav className="rail" aria-label={t('工作台', 'Workspace')}>
        <Logo />
        <IconButton
          label={t('设备', 'Devices')}
          current={isDevice}
          action={() => changeView('devices')}
        >
          <Server size={20} />
        </IconButton>
        {registrationEnabled() && (
          <IconButton
            label={t('私有网络', 'Private networks')}
            action={() => setNetworksOpen(true)}
          >
            <Network size={20} />
          </IconButton>
        )}
        <IconButton
          label={t('身份', 'Identities')}
          current={!isDevice}
          action={() => changeView('identities')}
        >
          <KeyRound size={20} />
        </IconButton>
        <IconButton label={t('快捷指令', 'Snippets')} action={() => setLibrary({})}>
          <SquareCode size={20} />
        </IconButton>
        {(files.state.focus || files.state.jobs.length > 0) && (
          <IconButton
            className="file-toggle"
            current={files.state.visible}
            label={t('文件任务', 'File tasks') + (activeFiles ? ' (' + activeFiles + ')' : '')}
            action={() =>
              files.state.visible
                ? files.queue.minimize()
                : files.queue.show(files.state.jobs.length ? 'tasks' : 'browser')
            }
          >
            <ArrowDownUp size={19} />
            {activeFiles > 0 && <span aria-hidden="true">{activeFiles}</span>}
          </IconButton>
        )}
        {canRename && (
          <IconButton label={t('个人收件箱', 'Personal inbox')} action={() => setInboxOpen('rail')}>
            <Mail size={20} />
          </IconButton>
        )}
        <span className="space" />
        <LanguageButton compact />
        <IconButton
          label={t('账户 ', 'Account ') + email.slice(0, 2).toUpperCase()}
          className="avatar"
          action={() => setAccountOpen(true)}
        >
          {email.slice(0, 2).toUpperCase()}
        </IconButton>
      </nav>
      {sidebar && (
        <Browser
          key={category}
          category={category}
          records={records}
          agents={agents.snapshot.items}
          agentPager={agents.pager}
          checkingEmpty={checkingEmpty}
          agentId={agent?.device_id}
          selectAgent={selectAgent}
          stale={agents.stale}
          active={agent ? undefined : target?.item.id}
          search={search}
          select={navigate}
          create={create}
          close={() => setSidebar(false)}
          disabled={!snapshot}
        />
      )}
      <main className="stage">
        <header className="toolbar">
          <IconButton
            label={sidebar ? t('隐藏列表', 'Hide list') : t('显示列表', 'Show list')}
            action={() => setSidebar(!sidebar)}
          >
            {sidebar ? <PanelLeftClose size={18} /> : <PanelLeft size={18} />}
          </IconButton>
          {tabs.items.length ? (
            <button
              className={'active-tab' + (!tabs.active ? ' current' : '')}
              onClick={() => tabs.focus(null)}
              aria-label={t('查看所选条目 ', 'Show selected item ') + currentLabel}
              aria-pressed={!tabs.active}
            >
              {tabTitle}
            </button>
          ) : (
            <div className="active-tab current">{tabTitle}</div>
          )}
          <TabList tabs={tabs} />
          <span className="space" />
          {ssh && access && ssh.identityId === access.identity_id && (
            <IconButton label={'SFTP · ' + access.name} action={() => files.queue.open(access)}>
              <FolderOpen size={17} />
            </IconButton>
          )}
          <IconButton
            label={t('刷新列表', 'Refresh list')}
            disabled={refreshing || agents.busy}
            action={() => {
              void refresh()
              void agents.refresh()
            }}
          >
            {refreshing || agents.busy ? <Busy /> : <RefreshCw size={17} />}
          </IconButton>
        </header>
        {Boolean(error) && <Problem>{describe(error, t)}</Problem>}
        {agents.stale && (
          <Problem>
            {t(
              '无法获取 Agent 最新状态，请刷新列表。',
              'Agent status is unavailable. Refresh the list.',
            )}
          </Problem>
        )}
        {bindings.failed && (
          <Problem>
            {t(
              '未能验证终端连接许可，请刷新重试。',
              'Could not verify connection permissions. Refresh to retry.',
            )}
          </Problem>
        )}
        {files.state.failed && (
          <Problem>
            {t(
              '未能验证文件操作许可，请刷新重试。',
              'Could not verify file access. Refresh to retry.',
            )}
          </Problem>
        )}
        <Terminals
          tabs={tabs}
          reconnect={approved ? bindings.reconnect : hostKey.permits ? 'changed' : undefined}
          openLibrary={(target) => setLibrary({ target })}
        />
        {tabs.active ? null : agent ? (
          <AgentDetails
            key={installation(agent)}
            session={session}
            signOut={signOut}
            standby={agents.standby}
            item={agent}
            show={setAgentModal}
            stale={agents.stale}
            enabled={agents.snapshot.enabled}
          />
        ) : target ? (
          <Details
            target={target}
            hostKey={<HostKeyPanel control={hostKey} />}
            catalog={records}
            show={setDialog}
            navigate={navigate}
            openFiles={access ? () => files.queue.open(access) : undefined}
            openTerminal={
              approved && candidate
                ? () => tabs.open({ ...candidate, review: hostKey.snapshot?.key })
                : undefined
            }
          />
        ) : checkingEmpty ? (
          <div className="loading" role="status">
            {agents.busy ? <Busy /> : null}
            {agents.busy
              ? t('已撤销绑定，正在核对设备列表…', 'Binding revoked. Checking the device list…')
              : t(
                  '已撤销绑定。请刷新列表核对其余设备。',
                  'Binding revoked. Refresh the list to check for other devices.',
                )}
          </div>
        ) : snapshot ? (
          <Empty category={category} create={create} />
        ) : refreshing ? (
          <div role="status" className="loading">
            <Busy />
            {t('正在加载', 'Loading')}
          </div>
        ) : (
          <div className="empty">
            <button className="secondary" onClick={refresh}>
              {t('重试', 'Retry')}
            </button>
          </div>
        )}
        <footer className="status-bar">
          <ShieldCheck size={15} />
          <span>{t('已登录', 'Signed in')}</span>
          <span className="divider" />
          <span className="email">{email}</span>
          <span className="space" />
          {plan && (
            <span className="badge" title={t('上次核对的个人方案', 'Last verified plan')}>
              {plan.toUpperCase()}
            </span>
          )}
        </footer>
      </main>
      {files.state.visible && (
        <Suspense
          fallback={
            <div role="status" className="file-opening">
              <Busy />
              {t('正在打开文件面板', 'Opening files')}
            </div>
          }
        >
          <FileDock {...files} modalOpen={modalOpen} />
        </Suspense>
      )}
      {library && (
        <Suspense
          fallback={
            <div role="status" className="file-opening">
              <Busy />
            </div>
          }
        >
          <SnippetDialog
            session={session}
            target={library.target?.tab === tabs.active ? library.target : undefined}
            dismiss={() => setLibrary(null)}
            signOut={signOut}
          />
        </Suspense>
      )}
      {networksOpen && (
        <Suspense
          fallback={
            <div role="status" className="file-opening">
              <Busy />
            </div>
          }
        >
          <NetworkDialog
            session={accountSession}
            signOut={signOut}
            dismiss={() => setNetworksOpen(false)}
          />
        </Suspense>
      )}
      {inboxOpen && (
        <Suspense
          fallback={
            <div role="status" className="file-opening">
              <Busy />
            </div>
          }
        >
          <InboxDialog
            key={email}
            refreshAddress={refreshAddress}
            removal={{ pending: pendingRemoval, remember: setPendingRemoval }}
            session={accountSession}
            signOut={signOut}
            dismiss={() => {
              setInboxOpen(undefined)
              if (inboxOpen === 'account') setAccountOpen(true)
            }}
          />
        </Suspense>
      )}
      {username && (
        <Username
          session={session}
          signOut={signOut}
          changed={acceptName}
          suggestion={username === 'edit' ? undefined : username}
          dismiss={() => {
            setUsername(null)
            if (username === 'edit') setAccountOpen(true)
          }}
        />
      )}
      {auxiliaryOpen && (
        <Suspense
          fallback={
            <div role="status" className="file-opening">
              <Busy />
            </div>
          }
        >
          <Auxiliary
            key={email}
            refreshAddress={refreshAddress}
            session={accountSession}
            signOut={signOut}
            dismiss={() => {
              setAuxiliaryOpen(false)
              setAccountOpen(true)
            }}
          />
        </Suspense>
      )}
      {miniOpen && (
        <MiniLink
          key={email}
          refreshAddress={refreshAddress}
          session={accountSession}
          signOut={signOut}
          dismiss={() => {
            setMiniOpen(false)
            setAccountOpen(true)
          }}
        />
      )}
      {accountOpen && (
        <Account
          refreshAddress={canRename ? refreshAddress : undefined}
          auxiliary={
            canRename
              ? () => {
                  setAccountOpen(false)
                  setAuxiliaryOpen(true)
                }
              : undefined
          }
          linkMini={
            canRename
              ? () => {
                  setAccountOpen(false)
                  setMiniOpen(true)
                }
              : undefined
          }
          session={accountSession}
          openInbox={
            canRename
              ? () => {
                  setAccountOpen(false)
                  setInboxOpen('account')
                }
              : undefined
          }
          manageName={
            canRename
              ? () => {
                  setAccountOpen(false)
                  setUsername('edit')
                }
              : undefined
          }
          verified={verified}
          dismiss={() => setAccountOpen(false)}
          signOut={signOut}
          inUse={
            tabs.items.length > 0 ||
            files.state.jobs.some((job) => job.active || job.blob || job.canCheck)
          }
        />
      )}
      {agentModal === 'choose' ? (
        <ChooseMethod
          dismiss={() => setAgentModal(null)}
          ssh={() => {
            setAgentModal(null)
            setDialog({ action: 'save-device' })
          }}
          agent={() => setAgentModal({ kind: 'pair' })}
        />
      ) : agentModal ? (
        <AgentDialog
          action={agentModal}
          inventory={agents.snapshot}
          stale={agents.stale}
          csrf={session.csrf_token}
          retryAt={agents.retryAt}
          postpone={agents.setRetryAt}
          dismiss={() => setAgentModal(null)}
          expired={() => signOut(true)}
          complete={agentComplete}
        />
      ) : null}
      {dialog && (
        <Editor
          state={dialog}
          session={session}
          catalog={records}
          dismiss={() => setDialog(null)}
          saved={saved}
          signOut={signOut}
          reload={() => {
            setDialog(null)
            void refresh()
          }}
        />
      )}
    </div>
  )
}
