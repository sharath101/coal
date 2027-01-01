using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Xunit;

namespace Coal.Design.Tests
{
    /// <summary>
    /// COAL in SolidWorks speaks as designers do (docs/designs.md#the-panel). What each sentence says is held by the test
    /// of what it is about; this one holds all that stands in quotes, wherever it is said, to none of our own words.
    /// </summary>
    public class WordsTests
    {
        private static readonly Regex InQuotes = new Regex("\"((?:[^\"\\\\]|\\\\.)*)\"");
        private static readonly Regex Ours = new Regex(@"\b(add-ins?|bridge|kernel|mesh|install\w*)\b", RegexOptions.IgnoreCase);

        [Fact]
        public void Says_nothing_in_our_own_words()
        {
            var said = Directory.GetFiles(Path.Combine(AppContext.BaseDirectory, "../../../../../src"), "*.cs", SearchOption.AllDirectories)
                .Where(file => !Regex.IsMatch(file, @"[\\/]obj[\\/]"))
                .SelectMany(file => File.ReadAllLines(file).Select((line, i) => (Place: $"{Path.GetFileName(file)}:{i + 1}", Text: line.Trim())))
                .Where(line => !line.Text.StartsWith("//"))
                .SelectMany(line => InQuotes.Matches(line.Text).Select(m => (line.Place, Words: m.Groups[1].Value))).ToList();
            Assert.Contains(said, s => s.Words == "No part is open. Open the part first.");
            Assert.DoesNotContain(said, s => Ours.IsMatch(s.Words));
        }
    }
}
