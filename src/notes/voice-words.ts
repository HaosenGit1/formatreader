/** Words that end dictation (the page stops listening and leaves them out of the note). */
// Clear phrases count at the end of anything said; short words
// ("关掉", "stop") only when said on their own after a pause, so "把灯关掉" stays a note.
const PUN = '[\\s。.!！?？,，、~～]*';
export const STOP_END = new RegExp(`${PUN}(我?(说|讲)完(了|啦|毕)|就(说|讲)?(这些|这么多)(了|吧)?|(关掉|关闭|停止|结束)(语音|录音|听写)(吧)?|语音(结束|关闭)|完毕|i'?m done|that'?s all|stop (listening|recording)|end (of )?(note|recording))${PUN}$`, 'i');
export const STOP_ALONE = new RegExp(`^${PUN}(关掉|关闭|关了|关吧|停止|停下|停|结束|好了|好的就这样|没了|stop|done|finish(ed)?|over)${PUN}$`, 'i');

