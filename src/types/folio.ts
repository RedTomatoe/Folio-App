export type UserRole = 'admin' | 'member';

export interface Author {
  first: string;
  last: string;
}

export interface UserPublic {
  id: string;
  username: string;
  displayName: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  paperCount?: number;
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
  addedAt: string;
  updatedAt: string;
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

export interface CitationTemplate {
  id: string;
  name: string;
  description: string;
  formatString: string;
  etAlThreshold: number;
  authorStyle: AuthorCitationStyle;
  isBuiltIn: boolean;
  createdAt: string;
}

export type FolderStructure =
  | 'year_author_title'
  | 'author_year_title'
  | 'flat_author_year_title';

export type NamingPattern =
  | 'author_year_title'
  | 'year_author_title'
  | 'author_paren_year_title';

export interface LibrarySettings {
  folderStructure: FolderStructure;
  namingPattern: NamingPattern;
  enableCrossref: boolean;
  enableGeminiFallback: boolean;
  autoWatchInbox: boolean;
  inboxDir: string;
  libraryDir: string;
  geminiConfigured: boolean;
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

export type NotificationType = 'paper_shared' | 'comment_mention';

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

