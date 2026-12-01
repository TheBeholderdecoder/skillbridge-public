import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight, ArrowUpRight, Bell, Bookmark, Box, BriefcaseBusiness, Check, ChevronRight,
  Compass, House, ImagePlus, LayoutDashboard, LogOut, Mail, Menu,
  MessageCircle, Search, Send, ShieldCheck, Sparkles, Trash2, UserRound, Users, X,
} from 'lucide-react'
import { api } from './api'
import './styles.css'

type Role = 'hirer' | 'maker' | 'admin'
type Account = {
  id: string
  name: string
  email: string
  role: Role
  trade: string
  category: string
  location: string
  rate: number | null
  bio: string
  verified: boolean
}
type Artisan = Account & { image?: string; avatar?: string }
type Project = {
  id: string
  title: string
  description: string
  budget: number | null
  status: string
  created_at: string
  maker_id?: string
  maker_name?: string
  hirer_id?: string
  hirer_name?: string
}
type PortfolioItem = {
  id: string
  makerId: string
  makerName: string
  title: string
  description: string
  imageUrl: string
  createdAt: string
}
type Job = {
  id: string
  hirer_id: string
  title: string
  description: string
  category: string
  location: string
  budget: number | null
  status: 'open' | 'closed'
  created_at: string
  hirer_name?: string
  applications_count?: number
  application_id?: string | null
  application_status?: string | null
}
type JobApplication = {
  id: string
  job_id: string
  message: string
  status: 'pending' | 'accepted' | 'declined'
  created_at: string
  job_title: string
  maker_name?: string
  trade?: string
  hirer_name?: string
  category?: string
  location?: string
  budget?: number | null
}
type Conversation = {
  id: string
  hirer_id: string
  maker_id: string
  hirer_name: string
  maker_name: string
  last_message: string | null
  last_message_at: string | null
}
type ChatMessage = { id: string; conversation_id: string; sender_id: string; body: string; created_at: string }
type AdminSummary = {
  members: number
  active_makers: number
  open_projects: number
  pending_verifications: number
}

const categories = ['For You', 'Design', 'Development', 'Marketing', 'Writing', 'Video']
const roleNames: Record<Role, string> = { hirer: 'Hirer', maker: 'Maker', admin: 'Admin' }

function App() {
  const [user, setUser] = useState<Account | null>(null)
  const [booting, setBooting] = useState(true)
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login')
  const [activeNav, setActiveNav] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('For You')
  const [artisans, setArtisans] = useState<Artisan[]>([])
  const [savedIds, setSavedIds] = useState<string[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [jobs, setJobs] = useState<Job[]>([])
  const [jobApplications, setJobApplications] = useState<JobApplication[]>([])
  const [adminUsers, setAdminUsers] = useState<Account[]>([])
  const [adminSummary, setAdminSummary] = useState<AdminSummary | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [showAccount, setShowAccount] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [selectedMaker, setSelectedMaker] = useState<Artisan | null>(null)
  const [projectTitle, setProjectTitle] = useState('')
  const [projectDescription, setProjectDescription] = useState('')
  const [projectBudget, setProjectBudget] = useState('')
  const [profile, setProfile] = useState({ trade: '', category: '', location: '', rate: '', bio: '' })
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '', role: 'hirer' as 'hirer' | 'maker' })

  useEffect(() => {
    api<{ user: Account | null }>('/api/session')
      .then(({ user: current }) => setUser(current))
      .catch((cause: Error) => setError(cause.message))
      .finally(() => setBooting(false))
  }, [])

  useEffect(() => {
    if (!user) return
    setActiveNav(user.role === 'maker' ? 'My dashboard' : user.role === 'admin' ? 'Overview' : 'Discover')
    setProfile({
      trade: user.trade || '', category: user.category || '', location: user.location || '',
      rate: user.rate == null ? '' : String(user.rate), bio: user.bio || '',
    })
  }, [user])

  useEffect(() => {
    if (!user) return
    let active = true
    const handleError = (cause: Error) => { if (active) reportError(cause) }
    setError('')
    if (user.role === 'hirer') {
      api<{ makerIds: string[] }>('/api/saved').then(({ makerIds }) => { if (active) setSavedIds(makerIds) }).catch(handleError)
      api<{ projects: Project[] }>('/api/projects').then(({ projects: items }) => { if (active) setProjects(items) }).catch(handleError)
    } else if (user.role === 'maker') {
      api<{ projects: Project[] }>('/api/projects').then(({ projects: items }) => { if (active) setProjects(items) }).catch(handleError)
    } else {
      api<{ summary: AdminSummary }>('/api/admin/summary').then(({ summary }) => { if (active) setAdminSummary(summary) }).catch(handleError)
      api<{ users: Account[] }>('/api/admin/users').then(({ users }) => { if (active) setAdminUsers(users) }).catch(handleError)
    }
    if (user.role !== 'admin') {
      api<{ jobs: Job[] }>('/api/jobs').then(({ jobs: items }) => { if (active) setJobs(items) }).catch(handleError)
      api<{ applications: JobApplication[] }>('/api/job-applications').then(({ applications }) => { if (active) setJobApplications(applications) }).catch(handleError)
    }
    return () => { active = false }
  }, [user])

  useEffect(() => {
    if (!user || user.role === 'admin') return
    let active = true
    const loadArtisans = () => {
      const params = new URLSearchParams()
      if (search.trim()) params.set('search', search.trim())
      if (category !== 'For You') params.set('category', category)
      api<{ artisans: Artisan[] }>(`/api/artisans?${params}`)
        .then(({ artisans: items }) => { if (active) setArtisans(items) })
        .catch((cause: Error) => { if (active) reportError(cause) })
    }
    loadArtisans()
    const interval = window.setInterval(loadArtisans, 30_000)
    window.addEventListener('focus', loadArtisans)
    return () => {
      active = false
      window.clearInterval(interval)
      window.removeEventListener('focus', loadArtisans)
    }
  }, [user, search, category])

  function reportError(cause: Error) {
    setError(cause.message)
  }

  function showNotice(message: string) {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 3000)
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const path = authMode === 'register' ? '/api/auth/register' : '/api/auth/login'
      const payload = authMode === 'register'
        ? authForm
        : { email: authForm.email, password: authForm.password }
      const result = await api<{ user: Account }>(path, { method: 'POST', body: JSON.stringify(payload) })
      setAuthForm((current) => ({ ...current, password: '' }))
      setUser(result.user)
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    try {
      await api('/api/auth/logout', { method: 'POST' })
      setUser(null)
      setSavedIds([])
      setProjects([])
      setJobs([])
      setJobApplications([])
      setAdminUsers([])
      setAdminSummary(null)
      setArtisans([])
      setSelectedMaker(null)
      setProjectTitle('')
      setProjectDescription('')
      setProjectBudget('')
      setAuthForm({ name: '', email: '', password: '', role: 'hirer' })
      setError('')
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  async function toggleSaved(makerId: string) {
    if (!user) return
    const isSaved = savedIds.includes(makerId)
    try {
      const result = await api<{ makerIds: string[] }>(`/api/saved/${makerId}`, { method: isSaved ? 'DELETE' : 'PUT' })
      setSavedIds(result.makerIds)
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  async function submitProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedMaker) return
    setBusy(true)
    setError('')
    let sent = false
    try {
      await api('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          makerId: selectedMaker.id, title: projectTitle,
          description: projectDescription, budget: projectBudget || null,
        }),
      })
      sent = true
      setSelectedMaker(null)
      setProjectTitle('')
      setProjectDescription('')
      setProjectBudget('')
      showNotice('Project request sent')
      const result = await api<{ projects: Project[] }>('/api/projects')
      setProjects(result.projects)
    } catch (cause) {
      setError(sent ? 'Your request was sent, but the project list could not be refreshed. Reload the page to see it.' : (cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await api<{ user: Account; note: string }>('/api/profile', {
        method: 'PUT', body: JSON.stringify({ ...profile, rate: profile.rate || null }),
      })
      setUser(result.user)
      showNotice(result.note)
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function setProjectStatus(project: Project, status: 'accepted' | 'declined') {
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: JSON.stringify({ status }) })
      const result = await api<{ projects: Project[] }>('/api/projects')
      setProjects(result.projects)
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  async function verifyMaker(member: Account, verified: boolean) {
    try {
      await api(`/api/admin/makers/${member.id}/verification`, { method: 'PATCH', body: JSON.stringify({ verified }) })
      const [summary, members] = await Promise.all([
        api<{ summary: AdminSummary }>('/api/admin/summary'),
        api<{ users: Account[] }>('/api/admin/users'),
      ])
      setAdminSummary(summary.summary)
      setAdminUsers(members.users)
      showNotice(verified ? 'Maker verified and published' : 'Maker verification removed')
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  async function refreshJobs() {
    if (!user || user.role === 'admin') return
    const [jobResult, applicationResult] = await Promise.all([
      api<{ jobs: Job[] }>('/api/jobs'),
      api<{ applications: JobApplication[] }>('/api/job-applications'),
    ])
    setJobs(jobResult.jobs)
    setJobApplications(applicationResult.applications)
  }

  async function createJob(payload: { title: string; description: string; category: string; location: string; budget: string }) {
    await api('/api/jobs', {
      method: 'POST',
      body: JSON.stringify({ ...payload, budget: payload.budget || null }),
    })
    await refreshJobs()
    showNotice('Job posted to the SkillBridge board')
  }

  async function applyForJob(job: Job, message: string) {
    await api(`/api/jobs/${job.id}/applications`, { method: 'POST', body: JSON.stringify({ message }) })
    await refreshJobs()
    showNotice('Your application has been sent')
  }

  async function updateApplication(application: JobApplication, status: 'accepted' | 'declined') {
    await api(`/api/job-applications/${application.id}`, { method: 'PATCH', body: JSON.stringify({ status }) })
    await refreshJobs()
    showNotice(status === 'accepted' ? 'Application accepted. A conversation is ready.' : 'Application declined')
  }

  async function closeJob(job: Job) {
    await api(`/api/jobs/${job.id}`, { method: 'DELETE' })
    await refreshJobs()
    showNotice('Job closed')
  }

  if (booting) return <div className="loading-screen"><span className="brand-mark"><Box size={19} /></span><span>Loading SkillBridge…</span></div>
  if (!user) return <AuthScreen
    mode={authMode} setMode={setAuthMode} form={authForm} setForm={setAuthForm}
    submit={submitAuth} busy={busy} error={error}
  />

  const navItems = user.role === 'admin'
    ? [{ label: 'Overview', icon: LayoutDashboard }, { label: 'People', icon: Users }, { label: 'Listings', icon: BriefcaseBusiness }]
    : user.role === 'maker'
      ? [{ label: 'My dashboard', icon: LayoutDashboard }, { label: 'Jobs', icon: BriefcaseBusiness }, { label: 'Messages', icon: MessageCircle }]
      : [{ label: 'Discover', icon: Compass }, { label: 'Jobs', icon: BriefcaseBusiness }, { label: 'Saved craftspeople', icon: Bookmark }, { label: 'My hires', icon: BriefcaseBusiness }, { label: 'Messages', icon: MessageCircle }]

  const savedArtisans = artisans.filter((artisan) => savedIds.includes(artisan.id))
  const visibleArtisans = activeNav === 'Saved craftspeople' ? savedArtisans : artisans

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`}>
        <a className="brand" href="#" onClick={(event) => event.preventDefault()} aria-label="SkillBridge home">
          <span className="brand-mark"><Box size={19} strokeWidth={2.2} /></span><span>SkillBridge</span>
        </a>
        <div className="workspace-label">WORKSPACE</div>
        <div className="workspace-switch"><span className="workspace-avatar">{user.name.charAt(0).toUpperCase()}</span><span className="workspace-copy"><strong>{user.name}</strong><small>{roleNames[user.role]} account</small></span></div>
        <div className="nav-caption">{user.role === 'admin' ? 'ADMIN TOOLS' : 'MENU'}</div>
        <nav className="primary-nav" aria-label="Main navigation">
          {navItems.map(({ label, icon: Icon }) => <button key={label} className={`nav-item ${activeNav === label ? 'active' : ''}`} onClick={() => { setActiveNav(label); setMobileNavOpen(false) }}><Icon size={18} strokeWidth={1.8} /><span>{label}</span></button>)}
        </nav>
        <div className="sidebar-bottom">
          {user.role !== 'admin' && <div className="sidebar-promo"><span className="promo-icon"><Sparkles size={16} /></span><strong>Good work deserves to be seen.</strong><p>{user.role === 'maker' ? 'Complete your profile so hirers can find your craft.' : 'Find someone who can bring your next idea to life.'}</p><button onClick={() => user.role === 'maker' ? document.getElementById('maker-profile')?.scrollIntoView({ behavior: 'smooth' }) : setActiveNav('Discover')}>{user.role === 'maker' ? 'Update your profile' : 'Find a maker'} <ArrowRight size={14} /></button></div>}
          <div className="profile-switch"><span className="profile-initial">{user.name.charAt(0).toUpperCase()}</span><span className="profile-copy"><strong>{user.name}</strong><small>{user.email}</small></span><button aria-label="Sign out" onClick={signOut}><LogOut size={17} /></button></div>
        </div>
      </aside>
      {mobileNavOpen && <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
      <main className={`main-panel ${user.role === 'hirer' ? 'skill-main' : ''}`}>
        <header className={`topbar ${user.role === 'hirer' ? 'hirer-topbar' : ''}`}><button className="mobile-menu" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}><Menu size={21} /></button><div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{activeNav}</strong></div><div className="topbar-actions"><span className="account-role"><ShieldCheck size={14} /> {roleNames[user.role]} account</span><div className="topbar-divider" /><span className="topbar-name">{user.name}</span></div></header>
        {error && !selectedMaker && <div className="inline-error" role="alert"><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error"><X size={15} /></button></div>}
        {user.role === 'hirer'
          ? activeNav === 'Messages'
            ? <ChatCenter user={user} onError={reportError} />
            : activeNav === 'Jobs'
              ? <JobsBoard role={user.role} jobs={jobs} applications={jobApplications} onCreate={createJob} onApply={applyForJob} onReview={updateApplication} onClose={closeJob} />
              : <HirerDashboard nav={activeNav} search={search} setSearch={setSearch} category={category} setCategory={setCategory} artisans={visibleArtisans} savedIds={savedIds} toggleSaved={toggleSaved} projects={projects} onHire={setSelectedMaker} onNotice={showNotice} searchOpen={searchOpen} setSearchOpen={setSearchOpen} />
          : user.role === 'maker'
            ? activeNav === 'Messages'
              ? <ChatCenter user={user} onError={reportError} />
              : activeNav === 'Jobs'
                ? <JobsBoard role={user.role} jobs={jobs} applications={jobApplications} onCreate={createJob} onApply={applyForJob} onReview={updateApplication} onClose={closeJob} />
                : <MakerDashboard user={user} profile={profile} setProfile={setProfile} saveProfile={saveProfile} busy={busy} projects={projects} setProjectStatus={setProjectStatus} />
            : <AdminDashboard summary={adminSummary} members={adminUsers} verifyMaker={verifyMaker} />}
      </main>
      <MobileTabBar role={user.role} activeNav={activeNav} onNavigate={setActiveNav} onMessages={() => setActiveNav('Messages')} onProfile={() => setShowAccount(true)} />
      {selectedMaker && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedMaker(null) }}><section className="form-modal" role="dialog" aria-modal="true" aria-labelledby="project-modal-title"><button className="modal-close" aria-label="Close" onClick={() => setSelectedMaker(null)}><X size={18} /></button><div className="section-eyebrow">START A CONVERSATION</div><h2 id="project-modal-title">Send a project request</h2><p className="form-hint">Your request will be sent to {selectedMaker.name}.</p><form onSubmit={submitProject}><label>Project title<input required maxLength={120} value={projectTitle} onChange={(event) => setProjectTitle(event.target.value)} placeholder="What are you looking to make?" /></label><label>Project details<textarea required maxLength={2000} rows={4} value={projectDescription} onChange={(event) => setProjectDescription(event.target.value)} placeholder="Share a few details about your project." /></label><label>Budget in naira <span className="optional">(optional)</span><input type="number" min="0" step="1" value={projectBudget} onChange={(event) => setProjectBudget(event.target.value)} placeholder="e.g. 50000" /></label>{error && <p className="auth-error" role="alert">{error}</p>}<button className="primary-button modal-submit" disabled={busy}>{busy ? 'Sending…' : 'Send request'} <ArrowRight size={15} /></button></form></section></div>}
      {showAccount && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAccount(false) }}><section className="form-modal account-modal" role="dialog" aria-modal="true" aria-labelledby="account-modal-title"><button className="modal-close" aria-label="Close" onClick={() => setShowAccount(false)}><X size={18} /></button><div className="profile-initial account-modal-avatar">{user.name.charAt(0).toUpperCase()}</div><h2 id="account-modal-title">{user.name}</h2><p className="form-hint">{user.email} · {roleNames[user.role]} account</p><InstallHelp /><button className="outline-button" onClick={() => { setShowAccount(false); void signOut() }}><LogOut size={15} /> Sign out</button></section></div>}
      {notice && <div className="toast"><span className="toast-check"><Check size={14} /></span>{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={15} /></button></div>}
    </div>
  )
}

function InstallHelp() {
  return <details className="install-help"><summary>Install SkillBridge</summary><p>Android: open Chrome's menu and choose Install app or Add to Home screen. iPhone: open in Safari, tap Share, then Add to Home Screen. On a computer, use the install option in your browser's address bar or menu.</p></details>
}

function AuthScreen({ mode, setMode, form, setForm, submit, busy, error }: {
  mode: 'login' | 'register'
  setMode: (mode: 'login' | 'register') => void
  form: { name: string; email: string; password: string; role: 'hirer' | 'maker' }
  setForm: (form: { name: string; email: string; password: string; role: 'hirer' | 'maker' }) => void
  submit: (event: FormEvent<HTMLFormElement>) => void
  busy: boolean
  error: string
}) {
  return <main className="auth-page"><section className="auth-card"><a className="brand auth-brand" href="#"><span className="brand-mark"><Box size={19} /></span><span>SkillBridge</span></a><div className="eyebrow"><span className="eyebrow-dot" /> GOOD WORK FINDS GOOD PEOPLE</div><h1>{mode === 'register' ? 'Join the community.' : 'Welcome back.'}</h1><p className="auth-subtitle">{mode === 'register' ? 'Show your craft or find the right person for your next project.' : 'Sign in to find skilled makers or manage your work.'}</p>
    <form className="auth-form" onSubmit={submit}>
      {mode === 'register' && <><label>Your name<input autoComplete="name" required maxLength={80} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Your name" /></label><label>I want to<select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as 'hirer' | 'maker' })}><option value="hirer">Hire a craftsperson</option><option value="maker">Showcase my craft</option></select></label></>}
      <label>Email address<input type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="you@example.com" /></label>
      <label>Password<input type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} minLength={mode === 'register' ? 8 : 1} required value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'} /></label>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="primary-button auth-submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'register' ? 'Create account' : 'Sign in'} <ArrowRight size={16} /></button>
    </form>
    <p className="auth-switch">{mode === 'register' ? 'Already have an account?' : 'New to SkillBridge?'} <button onClick={() => setMode(mode === 'register' ? 'login' : 'register')}>{mode === 'register' ? 'Sign in' : 'Create an account'}</button></p><InstallHelp /><p className="auth-note">Admin access is managed by your SkillBridge administrator.</p>
  </section><div className="auth-aside"><div className="auth-aside-content"><span className="hero-kicker"><Sparkles size={14} /> A MARKETPLACE FOR HANDMADE TALENT</span><h2>There’s a skilled<br />hand for that.</h2><p>Meet independent makers, find your fit, and make something worth talking about.</p></div><span className="auth-aside-footer">SKILLBRIDGE · PEOPLE MAKING GOOD THINGS</span></div></main>
}

function HirerDashboard({ nav, search, setSearch, category, setCategory, artisans, savedIds, toggleSaved, projects, onHire, onNotice, searchOpen, setSearchOpen }: {
  nav: string; search: string; setSearch: (value: string) => void; category: string; setCategory: (value: string) => void
  artisans: Artisan[]; savedIds: string[]; toggleSaved: (id: string) => void; projects: Project[]
  onHire: (maker: Artisan) => void; onNotice: (message: string) => void
  searchOpen: boolean; setSearchOpen: (open: boolean) => void
}) {
  const showProjects = nav === 'My hires'
  const isSavedView = nav === 'Saved craftspeople'
  const searchInput = useRef<HTMLInputElement>(null)
  const categoryOptions = Array.from(new Set([...categories, ...artisans.map((artisan) => artisan.category).filter(Boolean)]))
  const featuredMaker = artisans[0]
  const artisanIds = artisans.map((artisan) => artisan.id).join(',')
  const [portfolioItems, setPortfolioItems] = useState<PortfolioItem[]>([])
  const [portfolioError, setPortfolioError] = useState('')

  useEffect(() => {
    let active = true
    const loadPortfolio = () => {
      api<{ items: PortfolioItem[] }>('/api/portfolio')
        .then(({ items }) => { if (active) { setPortfolioItems(items); setPortfolioError('') } })
        .catch((cause: Error) => { if (active) setPortfolioError(cause.message) })
    }
    loadPortfolio()
    const interval = window.setInterval(loadPortfolio, 30_000)
    window.addEventListener('focus', loadPortfolio)
    return () => {
      active = false
      window.clearInterval(interval)
      window.removeEventListener('focus', loadPortfolio)
    }
  }, [artisanIds])

  useEffect(() => {
    if (searchOpen) searchInput.current?.focus()
  }, [searchOpen])

  return <div className="page-content skill-page">
    <header className="skill-appbar">
      <a className="skill-brand" href="#" onClick={(event) => event.preventDefault()} aria-label="SkillBridge home"><span className="skill-logo"><Box size={22} strokeWidth={2.2} /></span><span>SkillBridge</span></a>
      <div className="skill-actions"><button className="skill-icon-button" aria-label="Notifications" onClick={() => onNotice('You are all caught up.')}><Bell size={21} /></button><button className="skill-icon-button" aria-label="Search makers" aria-expanded={searchOpen} onClick={() => setSearchOpen(!searchOpen)}><Search size={21} /></button></div>
    </header>
    {searchOpen && <label className="skill-search-field"><Search size={16} /><input ref={searchInput} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search talent or skills" aria-label="Search makers" /><button type="button" aria-label="Close search" onClick={() => setSearchOpen(false)}><X size={15} /></button></label>}

    <section className="skill-welcome">
      <h1>{showProjects ? 'Your project requests' : isSavedView ? 'Your saved talent' : 'Find Talent & Get Hired'}</h1>
      <p>{showProjects ? 'Keep track of the work you have requested.' : isSavedView ? 'The makers you have saved for later.' : 'Showcase your skills. Connect with opportunities.'}</p>
    </section>

    {!showProjects && <div className="skill-category-wrap"><div className="skill-category-list" role="tablist" aria-label="Filter makers by skill">
      {categoryOptions.map((item) => <button key={item} role="tab" aria-selected={category === item} className={`skill-chip ${category === item ? 'selected' : ''}`} onClick={() => setCategory(item)}>{item}</button>)}
    </div></div>}

    {showProjects
      ? <section className="skill-section"><ProjectList projects={projects} empty="Your project requests will appear here once you contact a maker." /></section>
      : <>
        {!isSavedView && <section className="skill-section featured-section">
          <div className="skill-section-heading"><h2>Featured Talent</h2><button className="skill-see-all" onClick={() => { setCategory('For You'); searchInput.current?.focus() }}>See all <ArrowRight size={16} /></button></div>
          {featuredMaker
            ? <FeaturedMaker artisan={featuredMaker} saved={savedIds.includes(featuredMaker.id)} onSave={() => toggleSaved(featuredMaker.id)} onHire={() => onHire(featuredMaker)} />
            : <EmptyState title="Talent will appear here" description="Verified maker profiles will show up as people join SkillBridge." compact />}
        </section>}

        {!isSavedView && <section className="skill-section top-skills-section">
          <h3>Top Skills</h3>
          <div className="top-skills">{artisans.length
            ? Array.from(new Set(artisans.flatMap((artisan) => [artisan.category, artisan.trade]).filter(Boolean))).slice(0, 6).map((skill) => <span className="skill-tag" key={skill}>{skill}</span>)
            : <span className="skill-section-note">Skills from verified makers will appear here.</span>}
          </div>
        </section>}

        <section className="skill-section portfolio-section">
          <div className="skill-section-heading"><h2>Portfolio Showcase</h2>{artisans.length > 2 && <button className="skill-see-all" onClick={() => { setCategory('For You'); searchInput.current?.focus() }}>See all <ArrowRight size={16} /></button>}</div>
          {portfolioError
            ? <p className="skill-section-note" role="alert">{portfolioError}</p>
            : portfolioItems.filter((item) => artisans.some((artisan) => artisan.id === item.makerId)).length
            ? <div className="portfolio-grid">{portfolioItems.filter((item) => artisans.some((artisan) => artisan.id === item.makerId)).slice(0, 8).map((item, index) => {
              const artisan = artisans.find((maker) => maker.id === item.makerId)
              return <PortfolioTile key={item.id} item={item} index={index} onClick={() => artisan && onHire(artisan)} />
            })}</div>
            : <EmptyState title={isSavedView ? 'No saved talent yet' : 'No portfolios to show yet'} description={isSavedView ? 'Save a maker profile and it will appear here.' : 'Maker portfolios will appear here as makers complete and save their profiles.'} compact />}
        </section>

        <section className="skill-section jobs-section">
          <div className="skill-section-heading"><h2>Jobs for You</h2><button className="skill-see-all" onClick={() => onNotice('Open My Hires to review your project requests.')}>See all <ArrowRight size={16} /></button></div>
          {projects.length
            ? <ProjectList projects={projects.slice(0, 2)} empty="" />
            : <EmptyState title="No jobs yet" description="Project opportunities will appear here when they are available." compact />}
        </section>
      </>}

    <PageFooter />
  </div>
}

function FeaturedMaker({ artisan, saved, onSave, onHire }: { artisan: Artisan; saved: boolean; onSave: () => void; onHire: () => void }) {
  return <article className="featured-talent-card">
    <button className="featured-maker-main" onClick={onHire}>
      <span className="featured-avatar">{artisan.name.charAt(0).toUpperCase()}</span>
      <span className="featured-maker-info"><strong>{artisan.name}</strong><span className="available-badge"><i /> Verified on SkillBridge</span><small>{artisan.trade}{artisan.category ? ` · ${artisan.category}` : ''}{artisan.location ? ` · ${artisan.location}` : ''}</small></span>
      <ArrowUpRight className="featured-open" size={18} />
    </button>
    <div className="featured-maker-meta"><span><ShieldCheck size={16} /> Verified profile</span><span><BriefcaseBusiness size={15} />{artisan.rate == null ? 'Rate on request' : `₦${artisan.rate.toLocaleString()} / day`}</span><span><Compass size={15} />{artisan.location || 'Location not set'}</span></div>
    <div className="featured-card-actions"><button className="featured-save-button" onClick={onSave} aria-label={saved ? 'Remove maker from saved' : 'Save maker'}><Bookmark size={16} fill={saved ? 'currentColor' : 'none'} />{saved ? 'Saved' : 'Save'}</button><button className="featured-hire-button" onClick={onHire}>Contact maker <ArrowRight size={16} /></button></div>
  </article>
}

function PortfolioTile({ item, index, onClick }: { item: PortfolioItem; index: number; onClick: () => void }) {
  return <button className={`portfolio-tile portfolio-tone-${index % 4}`} onClick={onClick}>
    <span className="portfolio-tile-art"><img src={item.imageUrl} alt="" /><span className="portfolio-tile-category">{item.makerName}</span></span>
    <span className="portfolio-tile-title">{item.title}</span><span className="portfolio-tile-subtitle">{item.description || item.makerName}</span>
  </button>
}

function MobileTabBar({ role, activeNav, onNavigate, onMessages, onProfile }: {
  role: Role; activeNav: string; onNavigate: (label: string) => void; onMessages: () => void; onProfile: () => void
}) {
  const tabs = role === 'hirer'
    ? [
      { label: 'Home', icon: House, nav: 'Discover' },
      { label: 'Jobs', icon: BriefcaseBusiness, nav: 'My hires' },
      { label: 'Messages', icon: Mail, action: onMessages },
      { label: 'Portfolio', icon: LayoutDashboard, nav: 'Saved craftspeople' },
      { label: 'Profile', icon: UserRound, action: onProfile },
    ]
    : role === 'maker'
      ? [
        { label: 'Home', icon: House, nav: 'My dashboard' },
        { label: 'Jobs', icon: BriefcaseBusiness, nav: 'Jobs' },
        { label: 'Messages', icon: Mail, action: onMessages },
        { label: 'Portfolio', icon: LayoutDashboard, nav: 'My dashboard' },
        { label: 'Profile', icon: UserRound, action: onProfile },
      ]
      : [
        { label: 'Home', icon: House, nav: 'Overview' },
        { label: 'People', icon: Users, nav: 'People' },
        { label: 'Listings', icon: BriefcaseBusiness, nav: 'Listings' },
        { label: 'Messages', icon: Mail, action: onMessages },
        { label: 'Profile', icon: UserRound, action: onProfile },
      ]

  const activeTab = role === 'hirer'
    ? activeNav === 'Discover' ? 'Home' : activeNav === 'My hires' ? 'Jobs' : activeNav === 'Saved craftspeople' ? 'Portfolio' : ''
    : role === 'maker'
      ? activeNav === 'Jobs' ? 'Jobs' : activeNav === 'My dashboard' ? 'Home' : ''
      : activeNav === 'Overview' ? 'Home' : activeNav

  return <nav className="mobile-tabbar" aria-label="Mobile navigation">{tabs.map(({ label, icon: Icon, nav, action }) => <button key={label} className={`mobile-tab ${activeTab === label ? 'active' : ''}`} onClick={() => action ? action() : nav && onNavigate(nav)}><Icon size={18} strokeWidth={activeTab === label ? 2.4 : 1.8} /><span>{label}</span></button>)}</nav>
}

function MakerDashboard({ user, profile, setProfile, saveProfile, busy, projects, setProjectStatus }: {
  user: Account; profile: { trade: string; category: string; location: string; rate: string; bio: string }
  setProfile: (value: { trade: string; category: string; location: string; rate: string; bio: string }) => void
  saveProfile: (event: FormEvent<HTMLFormElement>) => void; busy: boolean; projects: Project[]
  setProjectStatus: (project: Project, status: 'accepted' | 'declined') => void
}) {
  return <div className="page-content maker-content"><section className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-dot" /> YOUR MAKER SPACE</div><h1>Your work, <span>your way.</span></h1><p className="welcome-subtitle">Welcome, {user.name}. Keep your craft profile up to date.</p></div></section>
    <section className="maker-hero"><div className="maker-hero-copy"><span className="hero-kicker"><Sparkles size={13} /> YOUR SKILLBRIDGE STUDIO</span><h2>Let your work<br />do the talking.</h2><p>{user.verified ? 'Your profile and portfolio are visible to hirers.' : 'Complete and save your profile to publish it automatically. Hirers can then see your work and portfolio.'}</p><a className="hero-link" href="#maker-profile">{user.verified ? 'Update your profile' : 'Complete your profile'} <ArrowRight size={16} /></a></div><div className="maker-hero-art"><div className="portfolio-preview"><div className="preview-top"><span>YOUR SKILLBRIDGE PROFILE</span><ShieldCheck size={16} /></div><div className="profile-preview-content"><span className="artisan-avatar-initial large">{user.name.charAt(0).toUpperCase()}</span><strong>{user.name}</strong><span>{user.trade || 'Add your craft below'}</span></div><div className="preview-bottom"><span>{user.verified ? 'Published profile' : 'Profile not published'}</span><span>{user.verified ? 'Visible to hirers' : 'Complete profile to publish'}</span></div></div></div></section>
    <section className="maker-lower-grid"><div className="panel-card" id="maker-profile"><div className="panel-heading"><div><span className="section-eyebrow">YOUR PUBLIC PROFILE</span><h2>About your craft</h2></div><span className={`verification-pill ${user.verified ? 'verified' : ''}`}>{user.verified ? 'Published' : 'Not published'}</span></div><form className="profile-form" onSubmit={saveProfile}><div className="form-row"><label>Craft or trade<input required maxLength={100} value={profile.trade} onChange={(event) => setProfile({ ...profile, trade: event.target.value })} placeholder="e.g. Furniture maker" /></label><label>Category<select required value={profile.category} onChange={(event) => setProfile({ ...profile, category: event.target.value })}><option value="">Select a category</option>{categories.slice(1).map((item) => <option key={item}>{item}</option>)}</select></label></div><div className="form-row"><label>Location<input required maxLength={120} value={profile.location} onChange={(event) => setProfile({ ...profile, location: event.target.value })} placeholder="City or area" /></label><label>Daily rate in naira <span className="optional">(optional)</span><input type="number" min="0" value={profile.rate} onChange={(event) => setProfile({ ...profile, rate: event.target.value })} placeholder="e.g. 25000" /></label></div><label>About your work<textarea required maxLength={1200} rows={4} value={profile.bio} onChange={(event) => setProfile({ ...profile, bio: event.target.value })} placeholder="Tell hirers what you make and how you work." /></label><button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save profile'} <ArrowRight size={15} /></button></form></div>
      <div className="panel-card"><div className="panel-heading"><div><span className="section-eyebrow">PROJECT ACTIVITY</span><h2>Project requests</h2></div><span className="attention-count">{projects.filter((project) => project.status === 'pending').length}</span></div>{projects.length ? projects.map((project) => <div className="project-row" key={project.id}><div className="project-row-head"><strong>{project.title}</strong><span className={`project-status ${project.status}`}>{project.status}</span></div><small>From {project.hirer_name} · {new Date(project.created_at).toLocaleDateString()}</small><p>{project.description}</p>{project.budget != null && <small>Budget: ₦{project.budget.toLocaleString()}</small>}{project.status === 'pending' && <div className="project-actions"><button onClick={() => setProjectStatus(project, 'accepted')}>Accept</button><button onClick={() => setProjectStatus(project, 'declined')}>Decline</button></div>}</div>) : <EmptyState title="No project requests" description="Requests from hirers will appear here." compact />}</div>
    </section><PortfolioManager makerId={user.id} /><PageFooter /></div>
}

function PortfolioManager({ makerId }: { makerId: string }) {
  const [items, setItems] = useState<PortfolioItem[]>([])
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [imageData, setImageData] = useState('')
  const [imageName, setImageName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function loadItems() {
    const result = await api<{ items: PortfolioItem[] }>(`/api/portfolio?makerId=${encodeURIComponent(makerId)}`)
    setItems(result.items)
  }

  useEffect(() => {
    loadItems().catch((cause: Error) => setError(cause.message))
  }, [makerId])

  function chooseImage(file?: File) {
    setError('')
    setImageData('')
    setImageName('')
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Choose a JPEG, PNG, or WebP image.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Choose an image smaller than 5 MB.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageData(reader.result)
        setImageName(file.name)
      } else setError('Could not read the selected image.')
    }
    reader.onerror = () => setError('Could not read the selected image.')
    reader.readAsDataURL(file)
  }

  async function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!imageData) {
      setError('Choose a portfolio image first.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await api('/api/portfolio', { method: 'POST', body: JSON.stringify({ title, description, imageData }) })
      await loadItems()
      setTitle('')
      setDescription('')
      setImageData('')
      setImageName('')
      showPortfolioNotice('Portfolio project added')
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function removeItem(item: PortfolioItem) {
    setError('')
    try {
      await api(`/api/portfolio/${item.id}`, { method: 'DELETE' })
      setItems((current) => current.filter((entry) => entry.id !== item.id))
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  function showPortfolioNotice(message: string) {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 2600)
  }

  return <section className="portfolio-manager panel-card">
    <div className="panel-heading"><div><span className="section-eyebrow">SHOW WHAT YOU MAKE</span><h2>Your portfolio</h2></div><span className="portfolio-count">{items.length} / 20</span></div>
    <form className="portfolio-upload-form" onSubmit={addItem}>
      <label className="portfolio-file-picker"><ImagePlus size={19} /><span>{imageName || 'Choose a project image'}</span><input aria-label="Portfolio image" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseImage(event.target.files?.[0])} /></label>
      {imageData && <img className="portfolio-upload-preview" src={imageData} alt="Selected portfolio preview" />}
      <div className="form-row"><label>Project title<input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Handcrafted dining table" /></label><label>Short description <span className="optional">(optional)</span><input maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Materials, style, or process" /></label></div>
      <div className="portfolio-form-footer"><span>JPEG, PNG, or WebP · up to 5 MB</span><button className="primary-button" disabled={busy || items.length >= 20}>{busy ? 'Uploading…' : 'Add project'} <ArrowRight size={14} /></button></div>
    </form>
    {error && <p className="portfolio-error" role="alert">{error}</p>}
    {notice && <p className="portfolio-success" role="status">{notice}</p>}
    {items.length > 0 && <div className="maker-portfolio-grid">{items.map((item) => <article className="maker-portfolio-card" key={item.id}><img src={item.imageUrl} alt={item.title} /><div><strong>{item.title}</strong><p>{item.description || 'Portfolio project'}</p></div><button aria-label={`Delete ${item.title}`} onClick={() => removeItem(item)}><Trash2 size={15} /></button></article>)}</div>}
  </section>
}

function ChatCenter({ user, onError }: { user: Account; onError: (error: Error) => void }) {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const selectedIdRef = useRef(selectedId)
  selectedIdRef.current = selectedId
  const messageRequestRef = useRef(0)
  const endOfMessages = useRef<HTMLDivElement>(null)

  async function loadConversations() {
    const result = await api<{ conversations: Conversation[] }>('/api/conversations')
    setConversations(result.conversations)
    if (!selectedIdRef.current && result.conversations[0]) setSelectedId(result.conversations[0].id)
  }

  async function loadMessages(conversationId: string) {
    if (selectedIdRef.current !== conversationId) return
    const requestId = ++messageRequestRef.current
    const result = await api<{ messages: ChatMessage[] }>(`/api/conversations/${conversationId}/messages`)
    if (selectedIdRef.current === conversationId && requestId === messageRequestRef.current) setMessages(result.messages)
  }

  useEffect(() => {
    loadConversations().catch((cause: Error) => setError(cause.message))
    const interval = window.setInterval(() => loadConversations().catch(onError), 5000)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    setMessages([])
    setError('')
    if (!selectedId) {
      return
    }
    loadMessages(selectedId).catch((cause: Error) => setError(cause.message))
    const interval = window.setInterval(() => loadMessages(selectedId).catch(onError), 3500)
    return () => window.clearInterval(interval)
  }, [selectedId])

  useEffect(() => {
    endOfMessages.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages])

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const draft = drafts[selectedId] ?? ''
    if (!selectedId || !draft.trim()) return
    const conversationId = selectedId
    setBusy(true)
    setError('')
    let sent = false
    try {
      await api(`/api/conversations/${conversationId}/messages`, {
        method: 'POST', body: JSON.stringify({ message: draft.trim() }),
      })
      sent = true
      setDrafts((current) => ({ ...current, [conversationId]: current[conversationId] === draft ? '' : current[conversationId] }))
      await Promise.all([loadMessages(conversationId), loadConversations()])
    } catch (cause) {
      const message = sent
        ? 'Your message was sent, but the conversation could not be refreshed.'
        : (cause as Error).message
      if (selectedIdRef.current === conversationId) setError(message)
      else onError(new Error(sent ? message : `Message in the previous conversation was not confirmed: ${message}`))
    } finally {
      setBusy(false)
    }
  }

  const active = conversations.find((item) => item.id === selectedId)
  const otherName = active ? user.id === active.hirer_id ? active.maker_name : active.hirer_name : ''

  return <section className="page-content chat-page">
    <div className="skill-section-heading"><div><div className="section-eyebrow">YOUR INBOX</div><h2>Messages</h2></div></div>
    <div className="chat-layout">
      <aside className="chat-list panel-card">
        <div className="chat-list-title"><strong>Conversations</strong><span>{conversations.length}</span></div>
        {conversations.length ? conversations.map((item) => {
          const name = user.id === item.hirer_id ? item.maker_name : item.hirer_name
          return <button key={item.id} className={`chat-list-item ${selectedId === item.id ? 'active' : ''}`} onClick={() => { if (selectedIdRef.current !== item.id) { selectedIdRef.current = item.id; messageRequestRef.current += 1; setMessages([]); setSelectedId(item.id) } }}>
            <span className="chat-avatar">{name.charAt(0).toUpperCase()}</span><span className="chat-list-copy"><strong>{name}</strong><small>{item.last_message || 'Start a conversation'}</small></span>
          </button>
        }) : <EmptyState title="No messages yet" description="Project requests and accepted job applications will start conversations here." compact />}
      </aside>
      <div className="chat-window panel-card">
        {active ? <>
          <div className="chat-header"><span className="chat-avatar">{otherName.charAt(0).toUpperCase()}</span><span><strong>{otherName}</strong><small>SkillBridge conversation</small></span></div>
          {error && <p className="chat-error" role="alert">{error}</p>}
          <div className="chat-messages">
            {messages.length ? messages.map((message) => <div key={message.id} className={`chat-message ${message.sender_id === user.id ? 'own' : ''}`}><p>{message.body}</p><time>{new Date(message.created_at).toLocaleString()}</time></div>) : <EmptyState title="Say hello" description="Send a message to continue the conversation." compact />}
            <div ref={endOfMessages} />
          </div>
          <form className="chat-compose" onSubmit={sendMessage}><textarea maxLength={2000} rows={2} value={drafts[selectedId] ?? ''} onChange={(event) => setDrafts((current) => ({ ...current, [selectedId]: event.target.value }))} placeholder="Write a message…" aria-label="Message" /><button className="primary-button" disabled={busy || !(drafts[selectedId] ?? '').trim()} aria-label="Send message"><Send size={16} /><span>{busy ? 'Sending' : 'Send'}</span></button></form>
        </> : <div className="chat-empty"><MessageCircle size={25} /><strong>Select a conversation</strong><span>Choose a conversation to view messages.</span></div>}
      </div>
    </div>
  </section>
}

function JobsBoard({ role, jobs, applications, onCreate, onApply, onReview, onClose }: {
  role: 'hirer' | 'maker'
  jobs: Job[]
  applications: JobApplication[]
  onCreate: (job: { title: string; description: string; category: string; location: string; budget: string }) => Promise<void>
  onApply: (job: Job, message: string) => Promise<void>
  onReview: (application: JobApplication, status: 'accepted' | 'declined') => Promise<void>
  onClose: (job: Job) => Promise<void>
}) {
  const [formOpen, setFormOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState('')
  const [location, setLocation] = useState('')
  const [budget, setBudget] = useState('')
  const [applicationText, setApplicationText] = useState('')
  const [applyingTo, setApplyingTo] = useState('')
  const [openApplicationJob, setOpenApplicationJob] = useState('')
  const [jobApplications, setJobApplications] = useState<JobApplication[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submitJob(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onCreate({ title, description, category, location, budget })
      setTitle('')
      setDescription('')
      setCategory('')
      setLocation('')
      setBudget('')
      setFormOpen(false)
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function submitApplication(event: FormEvent<HTMLFormElement>, job: Job) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onApply(job, applicationText)
      setApplicationText('')
      setApplyingTo('')
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function loadApplications(job: Job) {
    if (openApplicationJob === job.id) {
      setOpenApplicationJob('')
      return
    }
    setError('')
    try {
      const result = await api<{ applications: JobApplication[] }>(`/api/jobs/${job.id}/applications`)
      setJobApplications(result.applications)
      setOpenApplicationJob(job.id)
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  async function review(application: JobApplication, status: 'accepted' | 'declined') {
    setError('')
    try {
      await onReview(application, status)
      setJobApplications((current) => current.map((item) => item.id === application.id ? { ...item, status } : item))
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  return <div className="page-content jobs-page">
    <section className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-dot" /> SKILLBRIDGE OPPORTUNITIES</div><h1>{role === 'hirer' ? 'Find the right person for the job.' : 'Find work that fits your skills.'}</h1><p className="welcome-subtitle">{role === 'hirer' ? 'Post a job and review applications from verified makers.' : 'Explore open projects posted by hirers.'}</p></div>{role === 'hirer' && <button className="primary-button" onClick={() => setFormOpen(!formOpen)}><BriefcaseBusiness size={16} /> Post a job</button>}</section>
    {error && <div className="inline-error" role="alert"><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError('')}><X size={15} /></button></div>}
    {formOpen && role === 'hirer' && <section className="panel-card job-create-card"><div className="panel-heading"><div><span className="section-eyebrow">NEW OPPORTUNITY</span><h2>Post a job</h2></div><button className="modal-close inline-close" onClick={() => setFormOpen(false)} aria-label="Close form"><X size={18} /></button></div><form className="profile-form" onSubmit={submitJob}><div className="form-row"><label>Job title<input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Design a small business website" /></label><label>Skill category<select required value={category} onChange={(event) => setCategory(event.target.value)}><option value="">Select a skill</option>{categories.slice(1).map((item) => <option key={item}>{item}</option>)}</select></label></div><label>What needs to be done<textarea required maxLength={3000} rows={4} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Describe the work, deliverables, and timeline." /></label><div className="form-row"><label>Location or work arrangement<input maxLength={120} value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Remote, Lagos, etc." /></label><label>Budget in naira <span className="optional">(optional)</span><input type="number" min="0" value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="e.g. 150000" /></label></div><button className="primary-button" disabled={busy}>{busy ? 'Posting…' : 'Publish job'} <ArrowRight size={15} /></button></form></section>}
    <section className="jobs-board">
      <div className="panel-heading"><div><span className="section-eyebrow">{role === 'hirer' ? 'YOUR POSTS' : 'OPEN OPPORTUNITIES'}</span><h2>{role === 'hirer' ? 'Jobs you posted' : 'Jobs for you'}</h2></div><span className="attention-count">{jobs.length}</span></div>
      {jobs.length ? jobs.map((job) => {
        const application = applications.find((item) => item.job_id === job.id)
        const list = jobApplications.filter((item) => item.job_id === job.id)
        return <article className="job-card" key={job.id}>
          <div className="job-card-heading"><span className="job-category">{job.category}</span><span className={`project-status ${job.status === 'open' ? 'accepted' : 'declined'}`}>{job.status}</span></div>
          <h3>{job.title}</h3><p>{job.description}</p>
          <div className="job-card-meta"><span><Compass size={14} />{job.location || 'Location flexible'}</span><span><BriefcaseBusiness size={14} />{job.budget == null ? 'Budget negotiable' : `₦${job.budget.toLocaleString()}`}</span><span>{new Date(job.created_at).toLocaleDateString()}</span></div>
          {role === 'maker' && <div className="job-card-action">{application ? <span className={`project-status ${application.status}`}>Application {application.status}</span> : job.application_id ? <span className={`project-status ${job.application_status || 'pending'}`}>Applied</span> : job.status === 'open' && <button className="primary-button" onClick={() => setApplyingTo(applyingTo === job.id ? '' : job.id)}>Apply for this job <ArrowRight size={14} /></button>}</div>}
          {role === 'maker' && applyingTo === job.id && <form className="job-apply-form" onSubmit={(event) => submitApplication(event, job)}><label>Tell the hirer why you are a good fit<textarea required maxLength={2000} rows={3} value={applicationText} onChange={(event) => setApplicationText(event.target.value)} placeholder="Describe your experience and approach." /></label><button className="primary-button" disabled={busy}>{busy ? 'Applying…' : 'Send application'} <Send size={14} /></button></form>}
          {role === 'hirer' && <div className="job-card-action"><button className="outline-button" onClick={() => loadApplications(job)}>{job.applications_count || 0} applications {openApplicationJob === job.id ? '↑' : '↓'}</button>{job.status === 'open' && <button className="text-link" onClick={() => onClose(job)}>Close job</button>}</div>}
          {role === 'hirer' && openApplicationJob === job.id && <div className="job-applications">{list.length ? list.map((item) => <div className="job-application" key={item.id}><div><strong>{item.maker_name}</strong><small>{item.trade || 'Verified maker'} · {new Date(item.created_at).toLocaleDateString()}</small><p>{item.message}</p></div><span className={`project-status ${item.status}`}>{item.status}</span>{item.status === 'pending' && <div className="project-actions"><button onClick={() => review(item, 'accepted')}>Accept</button><button onClick={() => review(item, 'declined')}>Decline</button></div>}</div>) : <p className="skill-section-note">No applications yet.</p>}</div>}
        </article>
      }) : <EmptyState title={role === 'hirer' ? 'No jobs posted yet' : 'No open jobs right now'} description={role === 'hirer' ? 'Post your first opportunity to connect with skilled makers.' : 'Check back soon for new work from hirers.'} />}
    </section>
    {role === 'maker' && applications.length > 0 && <section className="jobs-board"><div className="panel-heading"><div><span className="section-eyebrow">YOUR ACTIVITY</span><h2>Your applications</h2></div><span className="attention-count">{applications.length}</span></div><div className="job-applications maker-applications">{applications.map((application) => <article className="job-application" key={application.id}><div><strong>{application.job_title}</strong><small>{application.hirer_name} · {new Date(application.created_at).toLocaleDateString()}</small><p>{application.message}</p></div><span className={`project-status ${application.status}`}>{application.status}</span></article>)}</div></section>}
    <PageFooter />
  </div>
}

function AdminDashboard({ summary, members, verifyMaker }: { summary: AdminSummary | null; members: Account[]; verifyMaker: (member: Account, verified: boolean) => void }) {
  const waiting = members.filter((member) => member.role === 'maker' && !member.verified)
  return <div className="page-content admin-content"><section className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-dot" /> SKILLBRIDGE CONTROL ROOM</div><h1>Community <span>management.</span></h1><p className="welcome-subtitle">Review member accounts and maker verification requests.</p></div></section>
    {summary && <div className="admin-stats">{[['Members', summary.members], ['Verified makers', summary.active_makers], ['Open projects', summary.open_projects], ['Awaiting review', summary.pending_verifications]].map(([label, count]) => <div className="stat-card" key={label}><div className="stat-top"><span>{label}</span><span className="stat-icon"><Users size={17} /></span></div><div className="stat-value">{count}</div><small>Current total</small></div>)}</div>}
    <section className="panel-card recent-members"><div className="panel-heading"><div><span className="section-eyebrow">MEMBER DIRECTORY</span><h2>Accounts and maker review</h2></div><span className="attention-count">{waiting.length}</span></div>{members.length ? <div className="member-table"><div className="member-table-head"><span>MEMBER</span><span>CRAFT / ROLE</span><span>STATUS</span><span /></div>{members.map((member) => <div className="member-row" key={member.id}><span className="member-name"><span className="member-avatar">{member.name.charAt(0).toUpperCase()}</span><strong>{member.name}<small className="member-email">{member.email}</small></strong></span><span>{member.role === 'maker' ? member.trade || 'Maker profile incomplete' : roleNames[member.role]}</span><span><i className={`status-dot ${member.role === 'maker' && member.verified ? 'green' : member.role === 'maker' ? 'orange' : 'green'}`} />{member.role === 'maker' ? member.verified ? 'Verified' : 'Needs review' : 'Active'}</span><span>{member.role === 'maker' && <button className="review-button" onClick={() => verifyMaker(member, !member.verified)}>{member.verified ? 'Unpublish' : 'Verify maker'}</button>}</span></div>)}</div> : <EmptyState title="No members yet" description="New accounts will appear here." compact />}</section><PageFooter /></div>
}

function ProjectList({ projects, empty }: { projects: Project[]; empty: string }) {
  return projects.length
    ? <div className="project-list">{projects.map((project) => <article className="project-card" key={project.id}><div className="project-row-head"><strong>{project.title}</strong><span className={`project-status ${project.status}`}>{project.status}</span></div><p>{project.description}</p><div className="project-meta"><span>Maker: {project.maker_name}</span>{project.budget != null && <span>Budget: ₦{project.budget.toLocaleString()}</span>}<span>{new Date(project.created_at).toLocaleDateString()}</span></div></article>)}</div>
    : <EmptyState title="No project requests yet" description={empty} />
}

function EmptyState({ title, description, compact = false }: { title: string; description: string; compact?: boolean }) {
  return <div className={`empty-state ${compact ? 'compact' : ''}`}><span className="empty-icon"><Search size={19} /></span><strong>{title}</strong><p>{description}</p></div>
}

function PageFooter() {
  return <footer className="page-footer"><span>Made for people who make things happen.</span><span>© SkillBridge</span></footer>
}

export default App
