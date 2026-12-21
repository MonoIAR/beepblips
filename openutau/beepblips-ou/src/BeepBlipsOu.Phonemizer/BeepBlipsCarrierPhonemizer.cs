using OpenUtau.Api;
using OpenUtau.Core.Ustx;

namespace BeepBlipsOu {
    /// <summary>
    /// Host-pipeline carrier only. It gives every OpenUtau note group a single
    /// silent placeholder phoneme so the host can build phrases without an UTAU
    /// voicebank. The beepblips-ou renderer never reads this phoneme; it builds
    /// its own phonemes and timing from the notes and lyrics.
    /// </summary>
    [Phonemizer("beepblips-ou carrier", "JA CV", author: "beepblips", language: "JA")]
    public sealed class BeepBlipsCarrierPhonemizer : Phonemizer {
        public const string PhonemizerId = "BeepBlipsOu.BeepBlipsCarrierPhonemizer";

        public override void SetSinger(USinger singer) {
            // Deliberately no-op: the carrier voicebank has no meaning here.
        }

        public override Result Process(
                Note[] notes,
                Note? prev,
                Note? next,
                Note? prevNeighbour,
                Note? nextNeighbour,
                Note[] prevs) {
            return new Result {
                phonemes = new[] {
                    new Phoneme {
                        phoneme = "a",
                        position = 0,
                    },
                },
            };
        }
    }
}
