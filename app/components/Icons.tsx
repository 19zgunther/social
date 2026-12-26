import type { CSSProperties } from "react";
import {
  Aperture,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  AudioWaveform,
  Bell,
  BookOpen,
  Bot,
  Brush,
  Bug,
  Calendar,
  CalendarPlus,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleUserRound,
  Clock,
  Contrast,
  Copy,
  Crop,
  Droplets,
  Dumbbell,
  Eraser,
  Flag,
  Flame,
  Gamepad2,
  Globe,
  Hand,
  HardDrive,
  Heart,
  Home,
  Image,
  ImagePlus,
  LayoutList,
  ListChecks,
  Lock,
  LogOut,
  Maximize2,
  MessageCircle,
  MessageCirclePlus,
  MessageSquare,
  Moon,
  MoreHorizontal,
  MoveHorizontal,
  Music2,
  Palette,
  Pause,
  Pencil,
  PhoneOff,
  Pin,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Rss,
  Search,
  Send,
  Settings,
  Smile,
  Square,
  Sun,
  Thermometer,
  Trash2,
  Trophy,
  Undo2,
  Upload,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

export type { LucideIcon } from "lucide-react";

/** Navigate back */
export const BackIcon = ArrowLeft;
/** Navigate forward / continue */
export const ForwardIcon = ArrowRight;
/** Dismiss / close a surface */
export const CloseIcon = X;
/** Confirm / selected / resolved */
export const CheckIcon = Check;
/** Create / add item */
export const AddIcon = Plus;
/** Edit content */
export const EditIcon = Pencil;
/** Copy to clipboard */
export const CopyIcon = Copy;
/** Delete / remove */
export const DeleteIcon = Trash2;
/** Reload / refresh data */
export const RefreshIcon = RefreshCw;
/** Sort / reorder a list */
export const SortIcon = ArrowUpDown;
/** Overflow / more actions menu */
export const MoreIcon = MoreHorizontal;
/** Expand / collapse disclosure */
export const ChevronDownIcon = ChevronDown;
/** Step previous */
export const ChevronLeftIcon = ChevronLeft;
/** Step next / drill in */
export const ChevronRightIcon = ChevronRight;

/** Like a post */
export const LikeIcon = Heart;
/** Placeholder when no profile photo */
export const UserPlaceholderIcon = CircleUserRound;
/** Messages / feedback entry */
export const MessageIcon = MessageSquare;
/** Message bubble (chats list / messaging) */
export const MessagesIcon = MessageCircle;
/** Poll content indicator */
export const PollIcon = ListChecks;
/** Tier list content indicator */
export const TierListIcon = LayoutList;
/** Play media */
export const PlayIcon = Play;
/** Pause media / speech */
export const PauseIcon = Pause;
/** Stop media / speech */
export const StopIcon = Square;
/** Games / gamepad */
export const GamepadIcon = Gamepad2;
/** High scores / achievements */
export const TrophyIcon = Trophy;
/** Course / hole flag */
export const FlagIcon = Flag;
/** Daily challenge streak */
export const StreakIcon = Flame;
/** Workouts / strength training */
export const WorkoutsIcon = Dumbbell;
/** Daily challenge / calendar day */
export const DailyChallengeIcon = Calendar;
/** Home / title screen */
export const HomeIcon = Home;
/** Everyone / global board */
export const GlobeIcon = Globe;
/** Settings / gear */
export const SettingsIcon = Settings;
/** Push notifications */
export const NotificationsIcon = Bell;
/** Debug tools */
export const DebugIcon = Bug;
/** Local storage / cache */
export const StorageIcon = HardDrive;
/** Sign out */
export const LogOutIcon = LogOut;
/** Appearance / theme */
export const ThemeIcon = Palette;
/** Sheet music / notation */
export const MusicIcon = Music2;
/** Instrument tuner / pitch reference */
export const TunerIcon = AudioWaveform;
/** E-Reader / books */
export const BookIcon = BookOpen;
/** Upload file / PDF */
export const UploadIcon = Upload;
/** Fit PDF page to viewport */
export const FitPageIcon = Maximize2;
/** Fit PDF page to width */
export const FitWidthIcon = MoveHorizontal;
/** Night / dark reading mode */
export const NightModeIcon = Moon;
/** Audible metronome / volume on */
export const VolumeOnIcon = Volume2;
/** Silent metronome / muted */
export const VolumeOffIcon = VolumeX;
/** Personal bots */
export const BotIcon = Bot;
/** RSS feeds / syndication */
export const RssIcon = Rss;
/** Open emoji picker */
export const EmojiIcon = Smile;
/** Take a photo */
export const CameraIcon = Camera;
/** Image / photo attachment */
export const ImageIcon = Image;
/** Add / upload an image */
export const AddImageIcon = ImagePlus;
/** People / contributors */
export const PeopleIcon = Users;
/** Switch between linked developer accounts */
export const DevAccountsIcon = Users;
/** Sealed / locked shared event */
export const LockIcon = Lock;
/** Start a new chat/thread */
export const NewChatIcon = MessageCirclePlus;
/** Search / filter */
export const SearchIcon = Search;
/** Pin a chat */
export const PinIcon = Pin;

/** Wax seal mark for pending shared events */
export function WaxSealIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <circle cx="24" cy="24" r="18" fill="var(--danger-fill)" />
      <circle
        cx="24"
        cy="24"
        r="14.5"
        stroke="color-mix(in srgb, var(--foreground) 35%, transparent)"
        strokeWidth="1.5"
        fill="none"
      />
      <path
        d="M24 16.5a4 4 0 0 0-4 4v2.2h8V20.5a4 4 0 0 0-4-4Z"
        stroke="var(--foreground)"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect
        x="17.5"
        y="22.5"
        width="13"
        height="10"
        rx="2"
        stroke="var(--foreground)"
        strokeWidth="1.6"
      />
    </svg>
  );
}
/** Date picker */
export const CalendarIcon = Calendar;
/** Create a new event */
export const NewEventIcon = CalendarPlus;
/** Time picker */
export const ClockIcon = Clock;
/** Video call / video media */
export const VideoIcon = Video;
/** End call */
export const HangUpIcon = PhoneOff;
/** Send message / photo */
export const SendIcon = Send;
/** Capture shutter */
export const ShutterIcon = Circle;
/** Rotate / flip camera or image */
export const RotateIcon = RotateCcw;
/** Undo last action */
export const UndoIcon = Undo2;
/** Redo last action */
export const RedoIcon = Redo2;
/** Draw tool */
export const BrushIcon = Brush;
/** Erase tool */
export const EraserIcon = Eraser;
/** Pan / move canvas */
export const PanIcon = Hand;
/** Zoom in */
export const ZoomInIcon = ZoomIn;
/** Zoom out */
export const ZoomOutIcon = ZoomOut;
/** Crop adjustment */
export const CropIcon = Crop;
/** Brightness adjustment */
export const BrightnessIcon = Sun;
/** Contrast adjustment */
export const ContrastIcon = Contrast;
/** Saturation adjustment */
export const SaturationIcon = Droplets;
/** Warmth adjustment */
export const WarmthIcon = Thermometer;
/** Tint adjustment */
export const TintIcon = Palette;
/** Vignette adjustment */
export const VignetteIcon = Aperture;
/** Unresolved / open status */
export const UnresolvedIcon = Square;

type NavRgbIconProps = {
  active?: boolean;
  className?: string;
};

const HOUSE_MASK =
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8'/%3E%3Cpath d='M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'/%3E%3C/svg%3E")`;

const MESSAGE_CIRCLE_MASK =
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M7.9 20A9 9 0 1 0 4 16.1L2 22Z'/%3E%3C/svg%3E")`;

const IMAGES_MASK =
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m22 11-1.296-1.296a2.4 2.4 0 0 0-3.408 0L11 16'/%3E%3Cpath d='M4 8a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2'/%3E%3Ccircle cx='13' cy='7' r='1' fill='white'/%3E%3Crect x='8' y='2' width='14' height='14' rx='2'/%3E%3C/svg%3E")`;

const USER_ROUND_MASK =
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='12' cy='8' r='5'/%3E%3Cpath d='M20 21a8 8 0 0 0-16 0'/%3E%3C/svg%3E")`;

const MESSAGE_SQUARE_MASK =
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z'/%3E%3C/svg%3E")`;

const CALENDAR_MASK =
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M8 2v4'/%3E%3Cpath d='M16 2v4'/%3E%3Crect width='18' height='18' x='3' y='4' rx='2'/%3E%3Cpath d='M3 10h18'/%3E%3C/svg%3E")`;

const DUMBBELL_MASK =
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M17.596 12.768a2 2 0 1 0 2.829-2.829l-1.768-1.767a2 2 0 0 0 2.828-2.829l-2.828-2.828a2 2 0 0 0-2.829 2.828l-1.767-1.768a2 2 0 1 0-2.829 2.829z'/%3E%3Cpath d='m2.5 21.5 1.4-1.4'/%3E%3Cpath d='m20.1 3.9 1.4-1.4'/%3E%3Cpath d='M5.343 21.485a2 2 0 1 0 2.829-2.828l1.767 1.768a2 2 0 1 0 2.829-2.829l-6.364-6.364a2 2 0 1 0-2.829 2.829l1.768 1.767a2 2 0 0 0-2.828 2.829z'/%3E%3Cpath d='m9.6 14.4 4.8-4.8'/%3E%3C/svg%3E")`;

function NavRgbIcon({
  mask,
  active,
  className,
}: NavRgbIconProps & { mask: string }) {
  return (
    <span
      aria-hidden
      className={`nav-rgb-icon${active ? " nav-rgb-icon-active" : ""}${className ? ` ${className}` : ""}`}
      style={{ "--nav-rgb-mask": mask } as CSSProperties}
    />
  );
}

/** Bottom nav: Feed */
export function NavFeedIcon(props: NavRgbIconProps) {
  return <NavRgbIcon mask={HOUSE_MASK} {...props} />;
}

/** Bottom nav: Messages */
export function NavMessagesIcon(props: NavRgbIconProps) {
  return <NavRgbIcon mask={MESSAGE_CIRCLE_MASK} {...props} />;
}

/** Bottom nav: Shared event posts */
export function NavSharedPostsIcon(props: NavRgbIconProps) {
  return <NavRgbIcon mask={IMAGES_MASK} {...props} />;
}

/** Bottom nav: Profile */
export function NavProfileIcon(props: NavRgbIconProps) {
  return <NavRgbIcon mask={USER_ROUND_MASK} {...props} />;
}

/** Bottom nav: Feedback */
export function NavFeedbackIcon(props: NavRgbIconProps) {
  return <NavRgbIcon mask={MESSAGE_SQUARE_MASK} {...props} />;
}

/** Bottom nav: Events (hidden) */
export function NavEventsIcon(props: NavRgbIconProps) {
  return <NavRgbIcon mask={CALENDAR_MASK} {...props} />;
}

/** Bottom nav: Workouts */
export function NavWorkoutsIcon(props: NavRgbIconProps) {
  return <NavRgbIcon mask={DUMBBELL_MASK} {...props} />;
}
