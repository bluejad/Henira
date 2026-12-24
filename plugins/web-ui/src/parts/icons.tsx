// 图标收口（interfaces.md web 段视觉语言节：库可换——换集只动本文件）。
// phosphor 子路径导入（包根星号图在 2.1.1 不出 *Icon 主名）；显式组件清单——不用动态注册表，
// 组件名避开 phosphor 导出的 Icon 类型名。换图标集 = 重写本文件的小函数。
// 字重规范（基础件批 2026-11-20）：UI chrome 静态图标默认 bold——regular 细笔画在 ≤14px
// 操作钮尺寸下糊成「小点/空方块」（用户实拍根因）；品牌 Horse 用 fill、发送/停止等强调钮
// 沿用 bold/fill、Spinner 保持 regular（运动可读性优先于笔画力度）。

import { ArrowDownIcon } from "@phosphor-icons/react/dist/csr/ArrowDown";
import { ArrowLineUpIcon } from "@phosphor-icons/react/dist/csr/ArrowLineUp";
import { ArrowsInIcon } from "@phosphor-icons/react/dist/csr/ArrowsIn";
import { ArrowsOutIcon } from "@phosphor-icons/react/dist/csr/ArrowsOut";
import { ArrowUpIcon } from "@phosphor-icons/react/dist/csr/ArrowUp";
import { BookOpenIcon } from "@phosphor-icons/react/dist/csr/BookOpen";
import { BrainIcon } from "@phosphor-icons/react/dist/csr/Brain";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CaretLeftIcon } from "@phosphor-icons/react/dist/csr/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { CircleDashedIcon } from "@phosphor-icons/react/dist/csr/CircleDashed";
import { CircleHalfIcon } from "@phosphor-icons/react/dist/csr/CircleHalf";
import { CircleNotchIcon } from "@phosphor-icons/react/dist/csr/CircleNotch";
import { EyeIcon } from "@phosphor-icons/react/dist/csr/Eye";
import { FileCodeIcon } from "@phosphor-icons/react/dist/csr/FileCode";
import { FileTextIcon } from "@phosphor-icons/react/dist/csr/FileText";
import { FolderIcon } from "@phosphor-icons/react/dist/csr/Folder";
import { GearSixIcon } from "@phosphor-icons/react/dist/csr/GearSix";
import { GlobeIcon } from "@phosphor-icons/react/dist/csr/Globe";
import { HandIcon } from "@phosphor-icons/react/dist/csr/Hand";
import { HorseIcon } from "@phosphor-icons/react/dist/csr/Horse";
import { ImageIcon } from "@phosphor-icons/react/dist/csr/Image";
import { ListChecksIcon } from "@phosphor-icons/react/dist/csr/ListChecks";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { PauseIcon } from "@phosphor-icons/react/dist/csr/Pause";
import { PencilIcon } from "@phosphor-icons/react/dist/csr/Pencil";
import { PlayIcon } from "@phosphor-icons/react/dist/csr/Play";
import { PlugIcon } from "@phosphor-icons/react/dist/csr/Plug";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { ProhibitIcon } from "@phosphor-icons/react/dist/csr/Prohibit";
import { QuestionIcon } from "@phosphor-icons/react/dist/csr/Question";
import { QueueIcon } from "@phosphor-icons/react/dist/csr/Queue";
import { RobotIcon } from "@phosphor-icons/react/dist/csr/Robot";
import { ShieldCheckIcon } from "@phosphor-icons/react/dist/csr/ShieldCheck";
import { ShieldWarningIcon } from "@phosphor-icons/react/dist/csr/ShieldWarning";
import { SidebarSimpleIcon } from "@phosphor-icons/react/dist/csr/SidebarSimple";
import { StopIcon } from "@phosphor-icons/react/dist/csr/Stop";
import { TargetIcon } from "@phosphor-icons/react/dist/csr/Target";
import { TerminalIcon } from "@phosphor-icons/react/dist/csr/Terminal";
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import { WrenchIcon } from "@phosphor-icons/react/dist/csr/Wrench";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { XCircleIcon } from "@phosphor-icons/react/dist/csr/XCircle";

type Props = { size?: number; color?: string };

export function ArrowsInGlyph(props: Props) {
  return <ArrowsInIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

export function ArrowsOutGlyph(props: Props) {
  return <ArrowsOutIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 回底钮（R195）：输入框上方居中悬浮的圆图标钮，无可见文字 */
export function ArrowDownGlyph(props: Props) {
  return <ArrowDownIcon size={props.size ?? 16} color={props.color} weight="bold" />;
}

/** 侧栏开合（R194）：左/右各用一份，右侧镜像同一图标 */
export function SidebarGlyph(props: Props & { side?: "left" | "right" }) {
  return (
    <SidebarSimpleIcon
      size={props.size ?? 14}
      color={props.color}
      weight="bold"
      style={props.side === "right" ? { transform: "scaleX(-1)" } : undefined}
    />
  );
}

export function CaretDownGlyph(props: Props) {
  return <CaretDownIcon size={props.size ?? 12} color={props.color} weight="bold" />;
}

export function GearGlyph(props: Props) {
  return <GearSixIcon size={props.size ?? 16} color={props.color} weight="bold" />;
}

/** 品牌图标（Henira 词源 ἡνία「缰绳」——马具点题） */
export function HorseGlyph(props: Props) {
  return <HorseIcon size={props.size ?? 16} color={props.color} weight="fill" />;
}

export function MagnifierGlyph(props: Props) {
  return <MagnifyingGlassIcon size={props.size ?? 13} color={props.color} weight="bold" />;
}

export function PlusGlyph(props: Props) {
  return <PlusIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

export function BrainGlyph(props: Props) {
  return <BrainIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 技能工具行图标（2026-12-24：skill 身份/技能账目段——翻开的书=装载技能内容） */
export function BookOpenGlyph(props: Props) {
  return <BookOpenIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 网络工具行图标（D-096：web_search / web_fetch 身份——与状态语义无关） */
export function GlobeGlyph(props: Props) {
  return <GlobeIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 提问工具行图标（R184：ask_user 身份——与状态语义无关） */
export function QuestionGlyph(props: Props) {
  return <QuestionIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 任务清单工具行图标（todo_write 身份；D-099）——清单+勾，与圆盘族状态图标分工：
 *  身份进工具行，状态进清单条目 */
export function ListChecksGlyph(props: Props) {
  return <ListChecksIcon size={props.size ?? 16} color={props.color} weight="bold" />;
}

export function CaretGlyph(props: Props) {
  return <CaretRightIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 排队胶囊图标（2026-12-14 排队改胶囊）：队列语义——三条排队线 */
export function QueueGlyph(props: Props) {
  return <QueueIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 子智能体胶囊图标（2026-12-14 子智能体入口胶囊）：机器人＝子智能体身份 */
export function RobotGlyph(props: Props) {
  return <RobotIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 左向箭头（多题提问卡「上一题」——右向 CaretGlyph 不得复用） */
export function CaretLeftGlyph(props: Props) {
  return <CaretLeftIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

export function CheckGlyph(props: Props) {
  return <CheckCircleIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

export function SpinnerGlyph(props: Props) {
  return <CircleNotchIcon size={props.size ?? 14} color={props.color} />;
}

/* 状态实心圆盘族（2026-12-04 用户实拍指认子代理行首「○ / ✓」丑）：同一族圆盘形状、
   统一 fill 字重——完成=实心盘+勾、停止=斜杠盘、失败=叉盘、运行=实心盘缺角。
   细描边小圆圈在 15px 下糊成「小点/空圈」（与本文件顶部字重规范同因）。
   运行态也曾漏在族外（CircleNotch regular 细圈 = 用户眼里「还是原来的图标」），
   补 SpinnerDiscGlyph：fill 缺角盘 + 900ms spin（00-motion.css）。 */

/** 完成：实心圆盘 + 勾（fill） */
export function CheckDiscGlyph(props: Props) {
  return <CheckCircleIcon size={props.size ?? 15} color={props.color} weight="fill" />;
}

/** 被停止：禁止圆盘（圆+斜杠，fill；phosphor 2.1.1 无 CircleSlash，Prohibit 即同形） */
export function ProhibitGlyph(props: Props) {
  return <ProhibitIcon size={props.size ?? 15} color={props.color} weight="fill" />;
}

/** 失败：叉圆盘（fill） */
export function XCircleGlyph(props: Props) {
  return <XCircleIcon size={props.size ?? 15} color={props.color} weight="fill" />;
}

/** 运行：实心盘缺角（CircleNotch fill）——形状进族，转起来是 loader，静止也读作盘 */
export function SpinnerDiscGlyph(props: Props) {
  return <CircleNotchIcon size={props.size ?? 15} color={props.color} weight="fill" />;
}

/** 任务清单状态族（todo 批 2026-12-13）：同族圆盘形状、fill 字重——
 *  完成 = 实心盘+勾（CheckDiscGlyph）、进行中 = 半圆盘（半满=正在做）、
 *  待办 = 虚线盘（还没填上）、取消 = 禁止盘（ProhibitGlyph）。文本符号（×/→/□/−）
 *  不进族——它们不是图标，只是符号（2026-12-04 家族同因：细描边符号在 15px 下糊）。 */

/** 进行中：半圆盘（fill）——同族圆盘，半满读作"正在做这一条" */
export function HalfDiscGlyph(props: Props) {
  return <CircleHalfIcon size={props.size ?? 15} color={props.color} weight="fill" />;
}

/** 待办：虚线盘（bold 虚线在 15px 下仍可辨——比实心小点更明确地读作"空的"） */
export function DashedDiscGlyph(props: Props) {
  return <CircleDashedIcon size={props.size ?? 15} color={props.color} weight="bold" />;
}

/** 代码块伪文件名文件图标（E4 头部条——语言串按文件名样式显示的视觉锚） */
export function CodeGlyph(props: Props) {
  return <FileCodeIcon size={props.size ?? 12} color={props.color} weight="bold" />;
}

export function WarnGlyph(props: Props) {
  return <WarningIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 权限 chip（D-080）：输入卡工具排左端的模式入口 */
export function ShieldGlyph(props: Props) {
  return <ShieldCheckIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 权限档「改前询问」：伸手止步 = 先问我（与完全访问的警示盾成对） */
export function HandGlyph(props: Props) {
  return <HandIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 权限档「完全访问」：警示盾——与 chip 的 danger 语义同源 */
export function ShieldWarnGlyph(props: Props) {
  return <ShieldWarningIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

export function XGlyph(props: Props) {
  return <XIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 打开子会话（2026-12-04 用户拍板 B：眼睛=查看子会话；[zcode] Eye 同语义在用。
 *  外链/播放/气泡/箭头/尖括号五轮全被否——播放撞停止成媒体对、气泡撞用户消息气泡。） */
export function EyeGlyph(props: Props) {
  return <EyeIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

export function SendGlyph(props: Props) {
  return <ArrowUpIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

export function StopGlyph(props: Props) {
  return <StopIcon size={props.size ?? 14} color={props.color} weight="fill" />;
}

export function SendNowGlyph(props: Props) {
  return <ArrowLineUpIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

export function PencilGlyph(props: Props) {
  return <PencilIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 终端工具行图标（bash/powershell） */
export function TerminalGlyph(props: Props) {
  return <TerminalIcon size={props.size ?? 16} color={props.color} weight="bold" />;
}

/** MCP 工具行图标 */
export function PlugGlyph(props: Props) {
  return <PlugIcon size={props.size ?? 16} color={props.color} weight="bold" />;
}

/** 兜底工具行图标（第三方/未知工具） */
export function WrenchGlyph(props: Props) {
  return <WrenchIcon size={props.size ?? 16} color={props.color} weight="bold" />;
}

/** 目录图标（中列 header 当前工作目录） */
export function FolderGlyph(props: Props) {
  return <FolderIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 图片预览 tab 图标 */
export function ImageGlyph(props: Props) {
  return <ImageIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 文件 chip 图标（读/编辑/写入的文件名前置） */
export function FileGlyph(props: Props) {
  return <FileTextIcon size={props.size ?? 16} color={props.color} weight="bold" />;
}

/** 长时目标（goal 条：composer.dock 条目；靶心 = 目标语义，dsh ui-goal GoalBar 同位） */
export function TargetGlyph(props: Props) {
  return <TargetIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 放弃目标（goal 条行级动作；垃圾桶 = 清除语义） */
export function TrashGlyph(props: Props) {
  return <TrashIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 暂停自动续跑（goal 条行级动作） */
export function PauseGlyph(props: Props) {
  return <PauseIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}

/** 恢复自动续跑（人类点火——goal 条行级动作） */
export function PlayGlyph(props: Props) {
  return <PlayIcon size={props.size ?? 14} color={props.color} weight="bold" />;
}
