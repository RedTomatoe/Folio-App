export type UserRole = 'admin' | 'supervisor' | 'member';

export type AcademicAvatarId =
  | 'atom'
  | 'microscope'
  | 'dna'
  | 'telescope'
  | 'flask'
  | 'compass'
  | 'manuscript'
  | 'circuit';

export interface Author {
  first: string;
  last: string;
}

export type FolderStructure =
  | 'year_author_title'
  | 'author_year_title'
  | 'flat_author_year_title';

export type NamingPattern =
  | 'author_year_title'
  | 'year_author_title'
  | 'author_paren_year_title';

export interface UserPublic {
  id: string;
  username: string;
  displayName: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  paperCount?: number;
  avatarId: AcademicAvatarId;
  defaultCitationTemplateId: string;
  defaultCollection: string;
  folderStructure: FolderStructure;
  namingPattern: NamingPattern;
  geminiConfigured: boolean;
  geminiKeyHint: string;
  libraryProxyUrl: string;
  effectiveLibraryProxyUrl: string;
  isLibraryProxyCustom: boolean;
}

export interface TagItem {
  id: string;
  name: string;
  bgColor: string;
  textColor: string;
  count?: number;
}

export type PaperVisibility = 'private' | 'shared_all' | 'restricted';
export type SharePermission = 'read' | 'edit';
export type ExtractionSource = 'local' | 'crossref' | 'gemini' | 'manual';

export interface PaperShare {
  userId: string;
  username: string;
  displayName: string;
  permission: SharePermission;
  sharedByUserId: string;
  createdAt: string;
}

export interface CommentMention {
  userId: string;
  username: string;
  displayName: string;
}

export type HighlightColor = 'amber' | 'blue' | 'emerald';

export interface HighlightRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfHighlight {
  id: string;
  paperId: string;
  userId: string;
  username: string;
  displayName: string;
  pageNumber: number;
  selectedText: string;
  rects: HighlightRect[];
  color: HighlightColor;
  commentId: string | null;
  createdAt: string;
}

export interface PaperComment {
  id: string;
  paperId: string;
  authorId: string;
  authorUsername: string;
  authorDisplayName: string;
  body: string;
  pageRef: number | null;
  quoteText?: string;
  quotePage?: number | null;
  quoteRects?: HighlightRect[];
  mentions: CommentMention[];
  createdAt: string;
  updatedAt: string;
}

export interface PaperRatingValues {
  quality: number;
  interest: number;
  applicability: number;
  updatedAt: string;
}

export interface PaperRatingEntry extends PaperRatingValues {
  userId: string;
  username: string;
  displayName: string;
}

export interface PaperRatingSummary {
  count: number;
  avgOverall: number | null;
  avgQuality: number | null;
  avgInterest: number | null;
  avgApplicability: number | null;
  myRating: PaperRatingValues | null;
}

export interface PaperDriveLink {
  driveFileId: string;
  driveFolderId: string;
  driveWebLink: string;
  syncedAt: string;
}

export interface PaperRecord {
  id: string;
  ownerId: string;
  ownerUsername: string;
  ownerDisplayName: string;
  visibility: PaperVisibility;
  fileHash: string;
  filePath: string;
  originalFilename: string;
  title: string;
  authors: Author[];
  year: number | null;
  venue: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  abstract: string;
  pageCount: number | null;
  extractionSource: ExtractionSource;
  needsReview: boolean;
  tags: string[];
  commentCount: number;
  shares: PaperShare[];
  mentionShares?: CommentMention[];
  mentionSharedWithMe: boolean;
  canEdit: boolean;
  ratingSummary: PaperRatingSummary;
  myDriveLink?: PaperDriveLink | null;
  isPinned: boolean;
  pinnedAt?: string | null;
  isRead: boolean;
  readAt?: string | null;
  deletedAt?: string | null;
  addedAt: string;
  updatedAt: string;
}

export interface BinPaperRecord extends PaperRecord {
  deletedAt: string;
  daysRemaining: number;
}

export interface UserDriveSettings {
  inboxFolderId: string;
  inboxFolderName: string;
  storageFolderId: string;
  storageFolderName: string;
  defaultVisibility: PaperVisibility;
  syncSubfolders: boolean;
  archiveIngestedToStorage: boolean;
  lastSyncedAt: string | null;
}

export interface DriveFolderItem {
  id: string;
  name: string;
  driveId?: string;
  isSharedDrive?: boolean;
}

export interface DrivePdfItem {
  id: string;
  name: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface PasswordResetRequestItem {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  email: string;
  createdAt: string;
}

export type AuthorCitationStyle =
  | 'apa'
  | 'mla'
  | 'chicago'
  | 'ieee'
  | 'harvard'
  | 'bibtex'
  | 'ris'
  | 'custom';

export type CitationTemplateSourceType = 'builtin' | 'template' | 'zotero' | 'upload';

export interface CitationTemplate {
  id: string;
  name: string;
  description: string;
  formatString: string;
  etAlThreshold: number;
  authorStyle: AuthorCitationStyle;
  isBuiltIn: boolean;
  sourceType: CitationTemplateSourceType;
  zoteroStyleId?: string;
  createdAt: string;
}

export interface ZoteroStyleCatalogEntry {
  id: string;
  title: string;
  styleUrl: string;
  updatedAt?: string;
  categories?: string[];
  fields?: string[];
  dependent?: boolean;
}

export interface LibrarySettings {
  folderStructure: FolderStructure;
  namingPattern: NamingPattern;
  enableCrossref: boolean;
  enableGeminiFallback: boolean;
  autoWatchInbox: boolean;
  defaultLibraryProxyUrl: string;
  inboxDir: string;
  libraryDir: string;
  geminiConfigured: boolean;
}

export interface BackupFileInfo {
  filename: string;
  createdAt: string;
  sizeBytes: number;
  trigger: 'auto' | 'manual';
  appVersion: string;
  counts: {
    users: number;
    papers: number;
    collections: number;
    milestones: number;
    records: number;
  };
}

export interface BackupListResponse {
  backups: BackupFileInfo[];
  maxRetained: number;
  autoBackupIntervalHours: number;
  excludesPdfBinaries: boolean;
}

export interface BackupRestoreResult {
  ok: boolean;
  restoredAt: string;
  sourceVersion: string;
  counts: Record<string, number>;
  sessionPreserved: boolean;
}

export interface IngestLogEntry {
  id: string;
  filename: string;
  status: 'ingested' | 'duplicate' | 'error';
  message: string;
  paperId: string | null;
  createdAt: string;
}

export interface AuthStatusResponse {
  needsAdminSetup: boolean;
  authenticated: boolean;
  user: UserPublic | null;
}

export type NotificationType =
  | 'paper_shared'
  | 'comment_mention'
  | 'group_reading_now'
  | 'supervisor_milestone';

export interface NotificationItem {
  id: string;
  type: NotificationType;
  actorUsername: string;
  actorDisplayName: string;
  paperId: string | null;
  paperTitle: string;
  commentId: string | null;
  summary: string;
  batchCount: number;
  isRead: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserMessage {
  id: string;
  threadId: string;
  senderId: string;
  senderUsername: string;
  senderDisplayName: string;
  senderAvatarId: AcademicAvatarId;
  recipientId: string;
  recipientUsername: string;
  recipientDisplayName: string;
  recipientAvatarId: AcademicAvatarId;
  subject: string;
  body: string;
  isRead: boolean;
  createdAt: string;
  readAt: string | null;
}

export interface CitationSource {
  title: string;
  authors: Author[];
  year: number | null;
  venue: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
}

export interface ScholarSearchResult {
  id: string;
  title: string;
  authors: string[];
  year: number | null;
  venue: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  abstract: string;
  citedByCount: number;
  landingUrl: string;
  pdfUrl: string;
  alternatePdfUrls: string[];
  isOpenAccess: boolean;
  source: 'openalex' | 'crossref';
  googleScholarUrl: string;
}

export interface CitationCollectionItem {
  id: string;
  collectionId: string;
  paperId: string | null;
  title: string;
  authors: Author[];
  year: number | null;
  venue: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  landingUrl: string;
  createdAt: string;
}

export interface CitationCollection {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  items: CitationCollectionItem[];
}

export interface GroupReadingNowPaper {
  id: string;
  title: string;
  authors: Author[];
  year: number | null;
  venue: string;
  note: string;
  setByUsername: string;
  setByDisplayName: string;
  setAt: string;
  isRead: boolean;
}

export interface GroupMemberSummary {
  userId: string;
  username: string;
  displayName: string;
  avatarId: AcademicAvatarId;
  role: 'admin' | 'member';
  addedAt: string;
}

export interface GroupBoard {
  id: string;
  name: string;
  description: string;
  isAllMembers: boolean;
  createdByUserId: string | null;
  members: GroupMemberSummary[];
  memberCount: number;
  readingNow: GroupReadingNowPaper | null;
  messageCount: number;
  lastMessageAt: string | null;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface GroupMessage {
  id: string;
  groupId: string;
  authorId: string;
  authorUsername: string;
  authorDisplayName: string;
  authorAvatarId: AcademicAvatarId;
  authorRole: UserRole;
  body: string;
  isAnnouncement: boolean;
  createdAt: string;
}

export type BadgeCategory = 'annual_reading' | 'collection' | 'tags' | 'engagement';
export type BadgeMetric =
  | 'papers_read_year'
  | 'papers_collected'
  | 'distinct_tags'
  | 'papers_rated_or_commented'
  | 'group_messages';
export type BadgeTier = 'bronze' | 'silver' | 'gold' | 'platinum';
export type BadgeIconKey =
  | 'book'
  | 'flame'
  | 'award'
  | 'library'
  | 'tag'
  | 'compass'
  | 'sparkles'
  | 'message';

export interface BadgeDefinition {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: BadgeCategory;
  metric: BadgeMetric;
  threshold: number;
  tier: BadgeTier;
  iconKey: BadgeIconKey;
  colorHex: string;
  isYearly: boolean;
  isEnabled: boolean;
  sortOrder: number;
  earnedCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserEarnedBadge {
  id: string;
  badgeId: string;
  awardYear: number;
  progressValue: number;
  earnedAt: string;
  badge: BadgeDefinition;
}

export interface UserBadgeProgressItem {
  badge: BadgeDefinition;
  awardYear: number;
  earned: boolean;
  earnedAt: string | null;
  currentValue: number;
  threshold: number;
  percent: number;
}

export interface UserBadgesSummary {
  selectedYear: number;
  availableYears: number[];
  stats: {
    papersReadThisYear: number;
    papersReadAllTime: number;
    papersCollected: number;
    distinctTags: number;
    papersRatedOrCommented: number;
    groupMessages: number;
  };
  yearlyBreakdown: Array<{ year: number; count: number }>;
  items: UserBadgeProgressItem[];
  earnedBadges: UserEarnedBadge[];
}

export interface AppVersionInfo {
  version: string;
  baseVersion: string;
  channel: string;
  iteration: number;
  commit?: string;
}

export interface RssFeed {
  id: string;
  userId: string;
  title: string;
  feedUrl: string;
  siteUrl: string;
  isEnabled: boolean;
  lastFetchedAt: string | null;
  lastError: string;
  entryCount: number;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface RssEntry {
  id: string;
  feedId: string;
  feedTitle: string;
  guid: string;
  title: string;
  linkUrl: string;
  author: string;
  summary: string;
  publishedAt: string;
  isBookmarked: boolean;
  isRead: boolean;
  createdAt: string;
}

export type AcademicDegree = 'Honours' | 'Masters' | 'Doctorate' | 'Postdoc';
export type DegreeStatus = 'active' | 'completed';
export type SupervisionRelationship = 'primary' | 'co_supervisor';
export type SupervisorMilestoneCategory =
  | 'chapter'
  | 'meeting'
  | 'reading'
  | 'submission'
  | 'report'
  | 'other';
export type SupervisorMilestoneStatus = 'pending' | 'completed';

export interface NotificationPreferences {
  notifyOnDeadlineCreated: boolean;
  notifyOnDeadlineCompleted: boolean;
  notifyUpcomingDeadlines: boolean;
  reminderDaysBefore: number;
  notifyOverdueDeadlines: boolean;
  includeSelfCreated: boolean;
}

export interface SupervisionRecordMember {
  supervisorUserId: string | null;
  supervisorUsername: string;
  supervisorDisplayName: string;
  relationshipType: SupervisionRelationship;
}

export interface SupervisionRecord {
  id: string;
  studentUserId: string | null;
  studentUsername: string;
  studentDisplayName: string;
  degree: AcademicDegree;
  expectedStartDate: string;
  expectedCompletionDate: string;
  completedDate: string;
  thesisTitle: string;
  outcome: string;
  notes: string;
  nextDegree: string;
  myRelationship: SupervisionRelationship | null;
  supervisors: SupervisionRecordMember[];
  recordedByUserId: string | null;
  createdAt: string;
}

export interface SupervisorBrief {
  userId: string;
  username: string;
  displayName: string;
  email: string;
  avatarId: AcademicAvatarId;
  role: UserRole;
  relationshipType: SupervisionRelationship;
}

export interface StudentAssignedPaper {
  id: string;
  paperId: string;
  title: string;
  authors: Author[];
  year: number | null;
  venue: string;
  note: string;
  assignedByUserId: string;
  assignedByUsername: string;
  assignedByDisplayName: string;
  assignedAt: string;
  isRead: boolean;
  readAt: string | null;
}

export interface SupervisorMilestone {
  id: string;
  supervisorUserId: string;
  supervisorUsername: string;
  supervisorDisplayName: string;
  studentUserId: string;
  studentUsername: string;
  studentDisplayName: string;
  title: string;
  category: SupervisorMilestoneCategory;
  dueDate: string;
  dueTime: string;
  notes: string;
  linkedPaperId: string | null;
  linkedPaperTitle: string | null;
  status: SupervisorMilestoneStatus;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudentReadingActivitySummary {
  papersReadAllTime: number;
  papersReadThisYear: number;
  lastReadAt: string | null;
  assignedTotal: number;
  assignedReadCount: number;
}

export interface SupervisorStudentRecord {
  studentId: string;
  username: string;
  displayName: string;
  email: string;
  avatarId: AcademicAvatarId;
  isActive: boolean;
  degree: AcademicDegree;
  degreeStatus: DegreeStatus;
  completedAt: string;
  expectedStartDate: string;
  expectedCompletionDate: string;
  notes: string;
  primarySupervisor: SupervisorBrief | null;
  coSupervisors: SupervisorBrief[];
  myRelationship: SupervisionRelationship | null;
  readingActivity: StudentReadingActivitySummary;
  assignedPapers: StudentAssignedPaper[];
  milestones: SupervisorMilestone[];
  completedDegrees: SupervisionRecord[];
}

export interface SupervisorAssignablePaper {
  id: string;
  title: string;
  authors: Author[];
  year: number | null;
  venue: string;
}

export interface SupervisorOption {
  id: string;
  username: string;
  displayName: string;
  avatarId: AcademicAvatarId;
  role: UserRole;
}

export interface SupervisorOverviewResponse {
  students: SupervisorStudentRecord[];
  allSupervisors: SupervisorOption[];
  assignablePapers: SupervisorAssignablePaper[];
  records: SupervisionRecord[];
  notificationPreferences: NotificationPreferences;
  summary: {
    supervisedCount: number;
    totalStudents: number;
    totalAssignedPapers: number;
    completedAssignedPapers: number;
    upcomingMilestonesCount: number;
    overdueMilestonesCount: number;
    completedDegreesCount: number;
  };
}

export interface StudentSupervisionOverview {
  profile: {
    degree: AcademicDegree;
    degreeStatus: DegreeStatus;
    completedAt: string;
    expectedStartDate: string;
    expectedCompletionDate: string;
    notes: string;
  };
  primarySupervisor: SupervisorBrief | null;
  coSupervisors: SupervisorBrief[];
  readingActivity: StudentReadingActivitySummary;
  assignedPapers: StudentAssignedPaper[];
  milestones: SupervisorMilestone[];
  completedDegrees: SupervisionRecord[];
  notificationPreferences: NotificationPreferences;
}
