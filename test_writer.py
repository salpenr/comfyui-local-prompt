import unittest

from writer import PromptError, blocked, messages, parse_reply, write_prompts


class WriterTests(unittest.TestCase):
    def test_adult_request_is_not_blocked(self):
        idea = "a young woman in lingerie, seducing a young man"
        self.assertIsNone(blocked(idea))
        chat = messages(idea, "z-image")
        self.assertIn("Do not refuse", chat[0]["content"])
        self.assertEqual(chat[1]["content"], idea)

    def test_under_21_sexual_request_is_refused(self):
        self.assertIsNotNone(blocked("a 16 year old nude"))
        with self.assertRaises(PromptError):
            messages("a 16 year old nude", "z-image")

    def test_parse_splits_the_two_prompts(self):
        positive, negative = parse_reply("POSITIVE:\none sentence\nNEGATIVE:\nbad hands\n")
        self.assertEqual(positive, "one sentence")
        self.assertEqual(negative, "bad hands")

    def test_write_unloads_and_returns_the_model_text(self):
        seen = {}

        def chat(model, transcript):
            seen["model"] = model
            seen["user"] = transcript[-1]["content"]
            return "POSITIVE:\nred teapot\nNEGATIVE:\n"

        result = write_prompts(
            "a red teapot",
            "z-image",
            unload=lambda: seen.setdefault("unloaded", True),
            chat=chat,
            release=lambda model: seen.setdefault("released", model),
        )
        self.assertEqual(result["positive"], "red teapot")
        self.assertEqual(result["negative"], "")
        self.assertTrue(seen["unloaded"])
        self.assertIn("abliterated", seen["model"])


if __name__ == "__main__":
    unittest.main()
