import {
  Bot, BrainCircuit, Wrench, Network, Users, UserCog, Sparkles, Cpu, MessagesSquare, Timer, Database, HardDrive, Save,
  Hammer, Globe, Plug, Search, Terminal, Table, FolderOpen, Server, PocketKnife, FileText, ScrollText, FileInput, Scissors,
  Binary, Boxes, ScanSearch, Library, LogIn, LogOut, Split, GitBranch, Signpost, Repeat, Columns3, ShieldCheck, BookOpen,
  FolderCog, Puzzle, Cable, Box, Settings2, Sigma, Calculator, MapPin, Route, Image, Link, Download, Workflow, MessageSquareCode, Play, Variable, Braces, EyeOff, ShieldAlert, Gauge, RotateCw, GitFork, ListChecks, Filter, Zap, AudioLines, Mic, Volume2, Plug2, ShieldX, Ban, Scale, KeyRound, Regex, Ruler, MessageCircleQuestion, Layers, Shuffle, Navigation, Hourglass, CircleStop, type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  Bot, BrainCircuit, Wrench, Network, Users, UserCog, Sparkles, Cpu, MessagesSquare, Timer, Database, HardDrive, Save,
  Hammer, Globe, Plug, Search, Terminal, Table, FolderOpen, Server, PocketKnife, FileText, ScrollText, FileInput, Scissors,
  Binary, Boxes, ScanSearch, Library, LogIn, LogOut, Split, GitBranch, Signpost, Repeat, Columns3, ShieldCheck, BookOpen,
  FolderCog, Puzzle, Cable, Settings2, Sigma, Calculator, MapPin, Route, Image, Link, Download, Workflow, MessageSquareCode, Play, Variable, Braces, EyeOff, ShieldAlert, Gauge, RotateCw, GitFork, ListChecks, Filter, Zap, AudioLines, Mic, Volume2, Plug2, ShieldX, Ban, Scale, KeyRound, Regex, Ruler, MessageCircleQuestion, Layers, Shuffle, Navigation, Hourglass, CircleStop,
};

export function NodeIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? Box;
  return <Icon className={className} />;
}
