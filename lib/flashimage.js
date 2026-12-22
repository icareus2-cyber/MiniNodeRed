// The firmware image a browser writes to the chip. The ESP32 core fills its merged
// image up to the board's whole flash (16 MB for a 1 MB program): the empty end (0xFF,
// what erased flash holds) is left out, so it is neither sent nor written.
const SECTOR = 4096; // flash is erased in sectors: the image ends on one
function trimBlank(image) {
  let end = image.length;
  while (end > 0 && image[end - 1] === 0xff) end--;
  return image.subarray(0, Math.min(image.length, Math.max(SECTOR, Math.ceil(end / SECTOR) * SECTOR)));
}
module.exports = { trimBlank };
