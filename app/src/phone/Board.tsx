/* A board on the phone: the iPad's board, with Cyph's choices in a strip at the bottom where the thumb is (board.css). */
import { BoardFull } from "../ipad/study/BoardFull";
import { openChat } from "./Chat";
import { back } from "./kit";
import "../ipad/ipad.css";
import "katex/dist/katex.min.css";

export const BoardPage = ({ id }: { id: string }) => (
  <div className="ip ph-emb ph-board"><BoardFull boardId={id} onClose={back} onChat={(draft, pics) => openChat({ draft, pics })} /></div>
);
