import { useRef, useState, type FormEvent } from 'react'
import {
  ArrowUp,
  ChevronRight,
  Download,
  File as FileIcon,
  Folder,
  Link2,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react'
import { Busy, IconButton, Problem } from '../ui/common'
import { useLocale, type Translate } from '../ui/locale'
import { picker } from './download'
import { detailText, size, statusText } from './labels'
import { TaskActions } from './Jobs'
import type { FileQueue } from './queue'
import type { Task } from './task'
import { appendPath, validPath, type Entry, type Target } from './wire'

type ErrorKind = Awaited<ReturnType<FileQueue['start']>> | 'picker' | 'exists' | 'limit'
function message(kind: ErrorKind, t: Translate) {
  switch (kind) {
    case 'memory':
      return t(
        '当前浏览器最多可暂存 32 MiB。请先保存并移除暂存任务，或使用支持直接写入文件的浏览器。',
        'This browser can stage up to 32 MiB. Save and dismiss staged tasks or use a browser with direct file access.',
      )
    case 'localBusy':
      return t(
        '本机已有任务写入此文件，请另选保存位置。',
        'A transfer is writing to that local file. Choose another destination.',
      )
    case 'busy':
      return t(
        '相同路径已有任务，请先核对任务列表。',
        'A task already uses this path. Check your transfers first.',
      )
    case 'stale':
      return t(
        '设备授权已变更，请刷新设备列表。',
        'Device access changed. Refresh the device list.',
      )
    case 'picker':
      return t(
        '无法选择保存位置，请检查浏览器权限。',
        'Cannot choose a destination. Check browser permissions.',
      )
    case 'exists':
      return t(
        '同名条目已存在。请修改文件名，上传不会覆盖已有文件。',
        'That name is taken. Choose another name to avoid overwriting a file.',
      )
    case 'limit':
      return t('文件超过此设备允许的大小。', 'The file exceeds this device’s size limit.')
    case 'invalid':
      return t(
        '请输入有效的相对路径，禁止空段、点路径或反斜杠。',
        'Enter a relative path without empty segments, dot segments or backslashes.',
      )
  }
}
interface Props {
  queue: FileQueue
  target: Target
  listing?: Task
}

function EntryList({
  entries,
  path,
  target,
  queue,
  download,
}: Omit<Props, 'listing'> & {
  entries: Entry[]
  path: string
  download: (path: string, bytes: string) => void
}) {
  const { t } = useLocale()
  const canDownload = target.operations.includes('download')
  if (!entries.length)
    return <p className="file-blank">{t('此目录为空', 'This folder is empty')}</p>
  const order = { directory: 0, file: 1, link: 2, other: 3 }
  const sorted = entries
    .slice()
    .sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name))
  return (
    <ul className="remote-entries" aria-label={t('远端文件', 'Remote files')}>
      {sorted.map((entry) => {
        const full = appendPath(path, entry.name)
        const dir = entry.kind === 'directory'
        const file = entry.kind === 'file'
        const link = entry.kind === 'link'
        const Icon = dir ? Folder : link ? Link2 : FileIcon
        const label = dir
          ? t('目录', 'Folder')
          : link
            ? t('链接', 'Link')
            : file
              ? size(BigInt(entry.bytes))
              : t('其他', 'Other')
        const contents = (
          <>
            <Icon size={17} />
            <bdi className="file-name">{entry.name}</bdi>
            <span className="remote-kind">{label}</span>
          </>
        )
        return (
          <li key={entry.name} className={'remote-' + entry.kind}>
            {dir && full ? (
              <button onClick={() => queue.browse(target, full)}>
                {contents}
                <ChevronRight size={16} />
              </button>
            ) : (
              <div>
                {contents}
                {file && full && canDownload && (
                  <IconButton
                    label={t('下载 ', 'Download ') + entry.name}
                    action={() => download(full, entry.bytes)}
                  >
                    <Download size={16} />
                  </IconButton>
                )}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function Browser({ queue, target, listing }: Props) {
  const { t } = useLocale()
  const [file, setFile] = useState<File>()
  const [name, setName] = useState('')
  const [readPath, setReadPath] = useState('')
  const [issue, setIssue] = useState<ErrorKind>()
  const [picking, setPicking] = useState(false)
  const choose = useRef<HTMLInputElement>(null)
  const canList = target.operations.includes('list')
  const folder = canList ? (listing?.path ?? '') : ''
  const canUpload = target.operations.includes('upload')
  const canDownload = target.operations.includes('download')
  const entries = canList ? listing?.entries : undefined
  const limit = BigInt(target.max_bytes)
  const hint = message(issue, t)
  const native = picker()

  async function download(path: string, bytes?: string) {
    setIssue(undefined)
    if (picking) return
    if (!path || !validPath(path)) return setIssue('invalid')
    if (queue.blocked(target, path, 'download')) return setIssue('busy')
    if (bytes && BigInt(bytes) > limit) return setIssue('limit')
    if (!native && bytes && BigInt(bytes) > queue.available) return setIssue('memory')
    let handle: FileSystemFileHandle | undefined
    if (native) {
      setPicking(true)
      try {
        handle = await native({ suggestedName: path.split('/').at(-1)! })
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) setIssue('picker')
        return
      } finally {
        setPicking(false)
      }
    }
    setIssue(await queue.start(target, { operation: 'download', path, bytes, handle }))
  }
  async function upload(event: FormEvent) {
    event.preventDefault()
    if (!file) return
    const path = canList ? appendPath(folder, name) : name
    if (!path || !validPath(path)) return setIssue('invalid')
    if (entries?.some((e) => e.name === name)) return setIssue('exists')
    if (BigInt(file.size) > limit) return setIssue('limit')
    setIssue(await queue.start(target, { operation: 'upload', path, file }))
  }

  return (
    <div className="remote">
      {canList && (
        <div className="remote-toolbar">
          <IconButton
            label={t('上级目录', 'Parent folder')}
            disabled={!folder || listing?.active}
            action={() => queue.browse(target, folder.split('/').slice(0, -1).join('/'))}
          >
            <ArrowUp size={16} />
          </IconButton>
          <button
            className="remote-path"
            disabled={!folder || listing?.active}
            onClick={() => queue.browse(target, '')}
            title={t('返回根目录', 'Go to root')}
          >
            <span>/</span>
            <bdi className="file-name">{folder}</bdi>
          </button>
          <IconButton
            label={t('刷新目录', 'Refresh folder')}
            disabled={listing?.active}
            action={() => queue.browse(target, folder)}
          >
            {listing?.active ? <Busy /> : <RefreshCw size={15} />}
          </IconButton>
        </div>
      )}
      {canList && listing && !entries && (
        <div className="file-state" role="status">
          <p>{statusText(listing, t)}</p>
          {detailText(listing, t) && <p className="hint">{detailText(listing, t)}</p>}
          <TaskActions job={listing} />
        </div>
      )}
      {!canList && (
        <p className="hint">
          {t(
            '目录浏览未授权。请输入相对于文件根目录的路径。',
            'Folder browsing is unavailable. Enter a path relative to the file root.',
          )}
        </p>
      )}
      {!canList && canDownload && (
        <form
          className="transfer-form"
          onSubmit={(e) => {
            e.preventDefault()
            void download(readPath)
          }}
        >
          <label>
            {t('远端文件路径', 'Remote file path')}
            <input
              value={readPath}
              onChange={(e) => {
                setIssue(undefined)
                setReadPath(e.target.value)
              }}
              placeholder="reports/summary.csv"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
          </label>
          <button type="submit" className="secondary" disabled={picking}>
            <Download size={15} />
            {t('下载', 'Download')}
          </button>
        </form>
      )}
      {canUpload && (!canList || entries) && (
        <>
          <input
            type="file"
            hidden
            ref={choose}
            aria-label={t('选择本地文件', 'Choose a local file')}
            onChange={(e) => {
              const selected = e.target.files?.[0]
              e.target.value = ''
              if (selected) {
                setIssue(undefined)
                setName(selected.name)
                setFile(selected)
              }
            }}
          />
          {file ? (
            <form className="transfer-form" onSubmit={upload}>
              <div className="file-selected">
                <FileIcon size={15} />
                <bdi className="file-name">{file.name}</bdi>
                <span>{size(BigInt(file.size))}</span>
                <IconButton
                  label={t('取消选择', 'Clear selection')}
                  action={() => {
                    setFile(undefined)
                    setIssue(undefined)
                  }}
                >
                  <X size={16} />
                </IconButton>
              </div>
              <label>
                {canList ? t('远端文件名', 'Remote file name') : t('上传目标路径', 'Upload path')}
                <input
                  value={name}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  onChange={(e) => {
                    setName(e.target.value)
                    setIssue(undefined)
                  }}
                />
              </label>
              <p className="hint">
                {t(
                  '仅创建新文件，不覆盖同名条目。',
                  'Creates a new file. Existing entries are never overwritten.',
                )}
              </p>
              <button className="primary" type="submit">
                <Upload size={15} />
                {t('确认上传', 'Confirm upload')}
              </button>
            </form>
          ) : (
            <button className="secondary choose-upload" onClick={() => choose.current?.click()}>
              <Upload size={15} />
              {t('上传文件', 'Upload file')}
            </button>
          )}
        </>
      )}
      {hint && <Problem>{hint}</Problem>}
      {entries && (
        <EntryList
          queue={queue}
          target={target}
          entries={entries}
          path={folder}
          download={(path, bytes) => void download(path, bytes)}
        />
      )}
      {(canDownload || canUpload) && (
        <div className="file-limits">
          <span>
            {t('单个文件上限 ', 'File size limit ')}
            {size(limit)}
          </span>
          {canDownload && !native && (
            <span>
              {t('可暂存 ', 'Available buffer ')}
              {size(queue.available)}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
